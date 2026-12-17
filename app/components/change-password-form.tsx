import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/app/components/ui/button";
import { Input } from "@/app/components/ui/input";
import { Label } from "@/app/components/ui/label";
import { useAuth } from "@/app/providers/auth-provider";
import { mapAuthError, SAME_PASSWORD_MESSAGE } from "@/lib/auth-errors";

const fields = [
  { name: "current-password", label: "Contraseña actual", autoComplete: "current-password" },
  { name: "new-password", label: "Nueva contraseña", autoComplete: "new-password" },
  { name: "confirm-password", label: "Confirmar contraseña", autoComplete: "new-password" },
] as const;

export function ChangePasswordForm() {
  const { changePassword } = useAuth();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const submitting = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const currentInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) currentInput.current?.focus();
  }, [open]);

  function close() {
    setOpen(false);
    setError(null);
    trigger.current?.focus();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;

    const form = new FormData(event.currentTarget);
    const current = String(form.get("current-password") ?? "");
    const next = String(form.get("new-password") ?? "");
    const confirmation = String(form.get("confirm-password") ?? "");

    if (!current || !next || !confirmation) {
      setError("Completa los tres campos de contraseña.");
      return;
    }
    if (next.length < 6) {
      setError("La contraseña debe tener al menos 6 caracteres.");
      return;
    }
    if (next !== confirmation) {
      setError("Las contraseñas no coinciden.");
      return;
    }
    if (next === current) {
      setError(SAME_PASSWORD_MESSAGE);
      return;
    }

    submitting.current = true;
    setError(null);
    setSaving(true);
    try {
      const result = await changePassword(current, next);
      if (result.error) {
        setError(mapAuthError(result.error));
        return;
      }

      close();
      setSaved(true);
    } catch {
      setError("No se pudo confirmar el cambio. Intenta iniciar sesión con la nueva contraseña antes de volver a intentarlo.");
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  return (
    <div className="mb-6 space-y-3">
      <p className="text-sm text-muted-foreground">Actualiza la contraseña que usas para iniciar sesión.</p>
      <Button
        ref={trigger}
        type="button"
        variant="outline"
        className="rounded-xl"
        aria-expanded={open}
        aria-controls={open ? "profile-change-password" : undefined}
        onClick={() => {
          if (submitting.current) return;
          if (open) {
            close();
          } else {
            setSaved(false);
            setOpen(true);
          }
        }}
      >
        Cambiar contraseña
      </Button>
      <p role="status" className="text-sm text-foreground empty:hidden">
        {saved ? "Tu contraseña se actualizó correctamente." : ""}
      </p>
      {open && (
        <form id="profile-change-password" onSubmit={submit} noValidate className="max-w-sm space-y-3">
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {fields.map(({ name, label, autoComplete }) => (
            <div key={name} className="space-y-1.5">
              <Label htmlFor={`profile-${name}`}>{label}</Label>
              <Input
                ref={name === "current-password" ? currentInput : undefined}
                id={`profile-${name}`}
                name={name}
                type="password"
                autoComplete={autoComplete}
                required
                disabled={saving}
              />
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="secondary" disabled={saving}>
              {saving ? "Guardando…" : "Guardar contraseña"}
            </Button>
            <Button type="button" variant="outline" onClick={close} disabled={saving}>
              Cancelar
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
