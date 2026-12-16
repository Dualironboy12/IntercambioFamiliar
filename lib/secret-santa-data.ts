import { supabase } from "@/lib/supabaseClient";
import type { DataResult } from "@/lib/types";

export type SecretSantaResult =
  | {
      estado: "asignado";
      nombreDestinatario: string;
      regalosDestinatario: string[];
      participantes: number;
      candidatos: string[];
    }
  | { estado: "perfil_pendiente" }
  | { estado: "participantes_insuficientes"; participantes: number }
  | { estado: "sin_revelar" }
  | { estado: "fuera_del_intercambio" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseRpcResult(
  value: unknown,
  requireCandidates = false
): SecretSantaResult | null {
  if (!isRecord(value)) return null;

  const participants =
    typeof value.participantes === "number" ? value.participantes : null;
  const candidates = value.candidatos;
  const candidateNamesValid =
    candidates === undefined ||
    (Array.isArray(candidates) &&
      candidates.every((name): name is string => typeof name === "string"));

  if (value.estado === "asignado") {
    if (
      typeof value.nombre_destinatario !== "string" ||
      !Array.isArray(value.regalos_destinatario) ||
      !value.regalos_destinatario.every(
        (gift): gift is string => typeof gift === "string"
      ) ||
      participants === null ||
      !candidateNamesValid ||
      (requireCandidates && !Array.isArray(candidates))
    ) {
      return null;
    }

    return {
      estado: "asignado",
      nombreDestinatario: value.nombre_destinatario,
      regalosDestinatario: value.regalos_destinatario,
      participantes: participants,
      candidatos: Array.isArray(candidates) ? candidates : [],
    };
  }

  if (value.estado === "perfil_pendiente") {
    return { estado: "perfil_pendiente" };
  }

  if (value.estado === "participantes_insuficientes" && participants !== null) {
    return {
      estado: "participantes_insuficientes",
      participantes: participants,
    };
  }

  if (value.estado === "fuera_del_intercambio") {
    return { estado: "fuera_del_intercambio" };
  }

  if (value.estado === "sin_revelar") {
    return { estado: "sin_revelar" };
  }

  return null;
}

function parseResponse(
  data: unknown,
  error: { message: string } | null,
  requireCandidates = false
): DataResult<SecretSantaResult | null> {
  if (error) {
    return { data: null, error: error.message };
  }

  const row = Array.isArray(data) ? data[0] : data;
  const result = parseRpcResult(row, requireCandidates);

  if (!result) {
    return {
      data: null,
      error: "No pudimos interpretar el resultado del sorteo. Inténtalo de nuevo.",
    };
  }

  return { data: result, error: null };
}

export async function discoverSecretSanta(): Promise<
  DataResult<SecretSantaResult | null>
> {
  const { data, error } = await supabase.rpc("descubrir_amigo_secreto");
  return parseResponse(data, error, true);
}

export async function loadRevealedSecretSanta(): Promise<
  DataResult<SecretSantaResult | null>
> {
  const { data, error } = await supabase.rpc(
    "consultar_mi_asignacion_amigo_secreto"
  );
  return parseResponse(data, error);
}
