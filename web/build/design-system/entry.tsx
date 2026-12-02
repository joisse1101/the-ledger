// Entry for the design-system bundle: re-exports the app's own components under their public
// names, so the design system is built from the same source and cannot drift from it.
import type { ButtonHTMLAttributes } from "react";

export { Switch } from "../../src/components/Switch";
export { ButtonSelector } from "../../src/components/ButtonSelector";
export { ConfirmDialog } from "../../src/components/ConfirmDialog";

export type ButtonVariant = "default" | "primary" | "danger";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
}

const VARIANT_CLASS: Record<ButtonVariant, string> = {
  default: "button",
  primary: "button button-primary",
  danger: "button button-danger",
};

/** The app has no Button component, only the global `.button` classes in styles/app.css; this
 *  wraps them so the design system can show and use them. */
export function Button({ variant = "default", className, type = "button", ...rest }: ButtonProps) {
  const classes = [VARIANT_CLASS[variant], className].filter(Boolean).join(" ");
  return <button type={type} className={classes} {...rest} />;
}
