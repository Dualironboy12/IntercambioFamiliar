"use client";

import { useEffect, useState } from "react";
import { Button } from "./ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card";
import { useAuth } from "../providers/auth-provider";
import {
  discoverSecretSanta,
  loadRevealedSecretSanta,
  type SecretSantaResult,
} from "@/lib/secret-santa-data";

const SPIN_DURATION_MS = 1400;
const pause = (duration: number) =>
  new Promise<void>((resolve) => window.setTimeout(resolve, duration));

type ProfileState = {
  userId: string;
  result: SecretSantaResult | null;
  error: string | null;
};

async function animateRoulette(
  candidates: string[],
  recipient: string,
  showName: (name: string) => void
) {
  const names = candidates.length > 0 ? candidates : [recipient];
  let elapsed = 0;
  let step = 0;
  let delay = 55;

  while (elapsed < SPIN_DURATION_MS) {
    showName(names[step % names.length]);
    await pause(delay);
    elapsed += delay;
    step += 1;
    delay = Math.min(delay + 14, 175);
  }

  showName(recipient);
  await pause(180);
}

export function SecretSantaCard() {
  const { userId } = useAuth();
  const [profileState, setProfileState] = useState<ProfileState | null>(null);
  const [loading, setLoading] = useState(false);
  const [spinningName, setSpinningName] = useState<string | null>(null);
  const stateForUser =
    userId && profileState?.userId === userId ? profileState : null;
  const result = stateForUser?.result ?? null;
  const error = stateForUser?.error ?? null;
  const checking = Boolean(userId && !stateForUser);

  useEffect(() => {
    let cancelled = false;

    if (!userId) {
      return () => {
        cancelled = true;
      };
    }

    void loadRevealedSecretSanta()
      .then(({ data, error: loadError }) => {
        if (cancelled) return;
        setProfileState({
          userId,
          result: data?.estado === "sin_revelar" ? null : data,
          error: loadError,
        });
      })
      .catch((loadError: unknown) => {
        if (cancelled) return;
        setProfileState({
          userId,
          result: null,
          error:
            loadError instanceof Error
              ? loadError.message
              : "No se pudo consultar tu asignación. Inténtalo de nuevo.",
        });
      });

    return () => {
      cancelled = true;
    };
  }, [userId]);

  const handleDiscover = async () => {
    if (!userId) return;

    setLoading(true);
    setProfileState((previous) => ({
      userId,
      result: previous?.userId === userId ? previous.result : null,
      error: null,
    }));
    setSpinningName(null);

    try {
      const reduceMotion =
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
      const response = await discoverSecretSanta();
      if (response.error) {
        setProfileState((previous) => ({
          userId,
          result: previous?.userId === userId ? previous.result : null,
          error: response.error,
        }));
        return;
      }

      if (
        response.data?.estado === "asignado" &&
        !reduceMotion &&
        response.data.candidatos.length > 0
      ) {
        await animateRoulette(
          response.data.candidatos,
          response.data.nombreDestinatario,
          setSpinningName
        );
      }

      setProfileState({ userId, result: response.data, error: null });
    } catch (requestError) {
      setProfileState({
        userId,
        result: null,
        error:
          requestError instanceof Error
            ? requestError.message
            : "No se pudo completar el sorteo. Inténtalo de nuevo.",
      });
    } finally {
      setLoading(false);
      setSpinningName(null);
    }
  };

  const isAssigned = result?.estado === "asignado";
  const isBusy = loading || checking;

  return (
    <Card className="bg-muted/30 rounded-xl">
      <CardHeader className="px-4 pt-4">
        <CardTitle className="text-sm font-semibold text-muted-foreground">
          Te toca dar el regalo a...
        </CardTitle>
      </CardHeader>
      <CardContent className="px-4 pb-4">
        {isAssigned ? (
          <div aria-live="polite">
            <p className="text-xl sm:text-2xl font-semibold text-foreground">
              {result.nombreDestinatario}
            </p>
            <div className="mt-4 border-t border-border pt-3">
              <p className="text-sm font-semibold text-muted-foreground mb-2">
                Su lista de regalos
              </p>
              {result.regalosDestinatario.length === 0 ? (
                <p className="text-sm text-muted-foreground italic">
                  Aún no ha agregado regalos a su lista.
                </p>
              ) : (
                <ul className="list-disc list-inside space-y-1 text-sm text-foreground/80">
                  {result.regalosDestinatario.map((regalo, index) => (
                    <li key={`${regalo}-${index}`}>{regalo}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        ) : (
          <>
            <p className="text-sm text-muted-foreground mb-4">
              Tu asignación es privada y no cambiará después de revelarla.
            </p>
            {loading && spinningName && (
              <p
                aria-live="off"
                className="text-xl font-semibold text-foreground text-center mb-3 min-h-7"
              >
                {spinningName}
              </p>
            )}
            <Button
              type="button"
              onClick={() => void handleDiscover()}
              disabled={
                isBusy ||
                !userId ||
                result?.estado === "fuera_del_intercambio"
              }
              className="w-full rounded-xl bg-destructive hover:bg-destructive/90 text-destructive-foreground"
            >
              {checking ? (
                "Verificando asignación…"
              ) : loading ? (
                <>
                  <span
                    aria-hidden="true"
                    className="secret-santa-wheel"
                  >
                    <span>👤</span>
                    <span>🎁</span>
                    <span>👤</span>
                    <span>👤</span>
                  </span>
                  Sorteando…
                </>
              ) : result?.estado === "participantes_insuficientes" ||
                result?.estado === "perfil_pendiente" ? (
                "Intentar de nuevo"
              ) : result?.estado === "fuera_del_intercambio" ? (
                "Fuera del sorteo actual"
              ) : (
                "Descubre a quién le debes regalar"
              )}
            </Button>
          </>
        )}

        <div className="sr-only" aria-live="polite" aria-busy={isBusy}>
          {checking
            ? "Verificando si ya revelaste tu asignación."
            : loading
              ? "La ruleta está girando."
              : ""}
        </div>

        {error && (
          <p
            role="alert"
            className="text-sm text-destructive bg-destructive/10 border border-destructive/20 rounded-xl px-3 py-2 mt-3"
          >
            {error}
          </p>
        )}

        {!error && result?.estado === "perfil_pendiente" && (
          <p role="status" className="text-sm text-muted-foreground mt-3">
            Tu perfil aún se está preparando. Espera un momento y vuelve a
            intentarlo.
          </p>
        )}

        {!error && result?.estado === "participantes_insuficientes" && (
          <p role="status" className="text-sm text-muted-foreground mt-3">
            Se necesitan al menos dos participantes. Actualmente hay{" "}
            {result.participantes}; vuelve a intentarlo cuando se registren más
            personas.
          </p>
        )}

        {!error && result?.estado === "fuera_del_intercambio" && (
          <p role="status" className="text-sm text-muted-foreground mt-3">
            Tu cuenta se registró después de congelar la lista del intercambio
            actual. Quedarás pendiente para un intercambio futuro.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
