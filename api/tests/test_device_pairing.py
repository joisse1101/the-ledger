"""Device pairing rules: expiry, single use, credential clearing, the short code and the device file."""

import base64
import hashlib
import json
from dataclasses import asdict

import pytest
from log_events import events
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

from app import deps
from app.domain import device_pairing
from app.domain.device_pairing import Challenges, DeviceCredentials, PairRequests
from app.repositories.device_store import Device, DeviceStore


class Clock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self):
        return self.now


def b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


def make_key():
    private = ec.generate_private_key(ec.SECP256R1())
    numbers = private.public_key().public_numbers()
    jwk = {"kty": "EC", "crv": "P-256", "x": b64(numbers.x.to_bytes(32, "big")), "y": b64(numbers.y.to_bytes(32, "big"))}
    return private, jwk


def sign(private, message: str) -> str:
    """What WebCrypto produces: raw r || s, not DER."""
    der = private.sign(message.encode(), ec.ECDSA(hashes.SHA256()))
    r, s = decode_dss_signature(der)
    return b64(r.to_bytes(32, "big") + s.to_bytes(32, "big"))


def test_pair_request_expires_after_ten_minutes():
    clock = Clock()
    requests = PairRequests(clock=clock)
    request = requests.create("Phone", make_key()[1])

    clock.now += 599
    assert requests.get(request.id) is not None
    clock.now += 2

    assert requests.get(request.id) is None
    assert requests.pending() == []


def test_challenge_is_single_use():
    challenges = Challenges(clock=Clock())
    nonce, _ = challenges.issue()

    assert challenges.consume(nonce) is True
    assert challenges.consume(nonce) is False


def test_challenge_expires_after_sixty_seconds():
    clock = Clock()
    challenges = Challenges(clock=clock)
    nonce, expires_at = challenges.issue()

    assert expires_at == 1060.0
    clock.now += 61

    assert challenges.consume(nonce) is False


def test_credential_expires_after_one_hour():
    clock = Clock()
    credentials = DeviceCredentials(clock=clock)
    credential, _ = credentials.issue("dev1")

    clock.now += 3599
    assert credentials.resolve(credential) == "dev1"
    clock.now += 2

    assert credentials.resolve(credential) is None


def test_credentials_are_cleared_when_remote_mode_turns_off(monkeypatch):
    credentials = DeviceCredentials()
    monkeypatch.setattr(deps, "device_credentials", credentials)
    credential, _ = credentials.issue("dev1")

    deps.end_remote_session()

    assert credentials.resolve(credential) is None


def test_revoking_a_device_drops_only_its_credentials():
    credentials = DeviceCredentials()
    gone, _ = credentials.issue("dev1")
    kept, _ = credentials.issue("dev2")

    credentials.revoke_device("dev1")

    assert credentials.resolve(gone) is None
    assert credentials.resolve(kept) == "dev2"


def test_short_code_hashes_the_uncompressed_point_in_base32():
    private, jwk = make_key()
    point = private.public_key().public_bytes(Encoding.X962, PublicFormat.UncompressedPoint)
    expected = base64.b32encode(hashlib.sha256(point).digest()).decode().rstrip("=")[:6]

    assert device_pairing.short_code(jwk) == expected
    assert len(expected) == 6


@pytest.mark.parametrize(
    "mutate",
    [
        lambda j: {**j, "crv": "P-384"},
        lambda j: {**j, "kty": "RSA"},
        lambda j: {**j, "d": "secret"},
        lambda j: {**j, "x": "AAAA"},
        lambda j: {**j, "x": b64(bytes(32)), "y": b64(bytes(32))},
    ],
)
def test_validate_public_key_rejects_bad_keys(mutate):
    with pytest.raises(ValueError):
        device_pairing.validate_public_key(mutate(make_key()[1]))


def test_verify_signature_accepts_raw_signature_and_rejects_others():
    private, jwk = make_key()
    other_private, _ = make_key()

    assert device_pairing.verify_signature(jwk, "nonce", sign(private, "nonce")) is True
    assert device_pairing.verify_signature(jwk, "nonce", sign(private, "other")) is False
    assert device_pairing.verify_signature(jwk, "nonce", sign(other_private, "nonce")) is False
    assert device_pairing.verify_signature(jwk, "nonce", "not-a-signature!") is False


def test_pairings_reload_after_a_restart(tmp_path):
    path = tmp_path / "ledger" / "devices.json"
    device = Device("d1", "Phone", make_key()[1], 10.0, 20.0)
    DeviceStore(path).save(device)

    reloaded = DeviceStore(path).load()

    assert reloaded == [device]
    assert "d" not in reloaded[0].public_key_jwk


def test_store_remove_and_unreadable_file(tmp_path):
    path = tmp_path / "devices.json"
    store = DeviceStore(path)
    store.save(Device("d1", "Phone", make_key()[1], 1.0, 1.0))

    assert store.remove("d1") is True
    assert store.remove("d1") is False
    path.write_text("not json", encoding="utf-8")
    assert store.load() == []


def test_an_unreadable_device_file_logs_a_warning_with_its_name_and_error_type(tmp_path, logged):
    path = tmp_path / "private-folder" / "devices.json"
    path.parent.mkdir()
    path.write_text("not json", encoding="utf-8")

    assert DeviceStore(path).load() == []

    assert events(logged) == [("device_store.unreadable", "WARNING", {"name": "devices.json", "error_type": "JSONDecodeError"})]
    assert "private-folder" not in json.dumps(logged) and "Expecting value" not in json.dumps(logged)


def test_a_missing_device_file_logs_nothing(tmp_path, logged):
    assert DeviceStore(tmp_path / "devices.json").load() == []

    assert events(logged) == []


def test_a_bad_device_entry_is_skipped_with_one_warning_naming_the_file(tmp_path, logged):
    path = tmp_path / "devices.json"
    good = Device("d1", "Phone", make_key()[1], 1.0, 2.0)
    store = DeviceStore(path)
    store.save(good)
    path.write_text(json.dumps({"devices": [{"id": "broken"}, asdict(good)]}), encoding="utf-8")

    assert store.load() == [good]

    assert events(logged) == [("device_store.entry_skipped", "WARNING", {"name": "devices.json"})]
