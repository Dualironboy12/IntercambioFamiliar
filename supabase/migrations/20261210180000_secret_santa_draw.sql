CREATE TABLE public.intercambios_amigo_secreto (
  intercambio_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  creado_en timestamptz NOT NULL DEFAULT pg_catalog.now(),
  congelado_en timestamptz,
  actual boolean NOT NULL DEFAULT true
);

CREATE UNIQUE INDEX intercambios_amigo_secreto_uno_actual
  ON public.intercambios_amigo_secreto (actual)
  WHERE actual;

INSERT INTO public.intercambios_amigo_secreto DEFAULT VALUES;

CREATE TABLE public.asignaciones_amigo_secreto (
  intercambio_id uuid NOT NULL
    REFERENCES public.intercambios_amigo_secreto (intercambio_id) ON DELETE RESTRICT,
  dador_id uuid NOT NULL,
  destinatario_id uuid NOT NULL,
  nombre_destinatario text NOT NULL,
  regalos_destinatario text[] NOT NULL DEFAULT ARRAY[]::text[],
  revelado_en timestamptz,
  PRIMARY KEY (intercambio_id, dador_id),
  UNIQUE (intercambio_id, destinatario_id),
  CONSTRAINT asignaciones_sin_autoasignacion CHECK (dador_id <> destinatario_id)
);

COMMENT ON TABLE public.asignaciones_amigo_secreto IS
  'Emparejamiento privado e inmutable de cada intercambio, con nombre y regalos capturados al congelar el roster.';

-- Par de participantes que no pueden regalarse entre sí (en ninguna dirección).
-- Se guardan los UUID sin llave foránea a propósito: si una de las cuentas se
-- elimina, la configuración debe seguir existiendo (la regla simplemente queda
-- inactiva porque ya no hay roster que la incumpla). Se carga manualmente desde
-- el SQL Editor; no es accesible desde la API.
CREATE TABLE public.restricciones_amigo_secreto (
  unica boolean PRIMARY KEY DEFAULT true CHECK (unica),
  perfil_a uuid NOT NULL,
  perfil_b uuid NOT NULL,
  CONSTRAINT restriccion_perfiles_distintos CHECK (perfil_a <> perfil_b)
);

COMMENT ON TABLE public.restricciones_amigo_secreto IS
  'Única pareja de perfiles a los que no puede tocarles regalarse entre sí. Sin fila, el sorteo no se ejecuta.';

ALTER TABLE public.intercambios_amigo_secreto ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.asignaciones_amigo_secreto ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restricciones_amigo_secreto ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.intercambios_amigo_secreto FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public.asignaciones_amigo_secreto FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public.restricciones_amigo_secreto FROM PUBLIC, anon, authenticated, service_role;
GRANT ALL ON TABLE public.intercambios_amigo_secreto TO postgres;
GRANT ALL ON TABLE public.asignaciones_amigo_secreto TO postgres;
GRANT ALL ON TABLE public.restricciones_amigo_secreto TO postgres;

CREATE OR REPLACE FUNCTION public.descubrir_amigo_secreto()
RETURNS TABLE (
  estado text,
  nombre_destinatario text,
  regalos_destinatario text[],
  participantes integer,
  candidatos text[]
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_usuario uuid := auth.uid();
  v_intercambio_id uuid;
  v_congelado_en timestamptz;
  v_participantes uuid[];
  v_destinatarios uuid[];
  v_total integer;
  v_indice integer;
  v_intercambio integer;
  v_temporal uuid;
  v_par_a uuid;
  v_par_b uuid;
  v_restringido boolean;
  v_orden uuid[];
  v_permitidos integer[];
  v_nombre text;
  v_regalos text[];
  v_candidatos text[];
BEGIN
  IF v_usuario IS NULL THEN
    RAISE EXCEPTION USING
      ERRCODE = '28000',
      MESSAGE = 'Debes iniciar sesión para descubrir tu amigo secreto.';
  END IF;

  SELECT ia.intercambio_id, ia.congelado_en
    INTO v_intercambio_id, v_congelado_en
    FROM public.intercambios_amigo_secreto AS ia
   WHERE ia.actual
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No se encontró la configuración del intercambio actual.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM public.perfiles AS p
     WHERE p.id = v_usuario
  ) THEN
    RETURN QUERY SELECT
      'perfil_pendiente'::text,
      NULL::text,
      ARRAY[]::text[],
      0,
      ARRAY[]::text[];
    RETURN;
  END IF;

  IF v_congelado_en IS NULL THEN
    SELECT array_agg(p.id ORDER BY p.id)
      INTO v_participantes
      FROM public.perfiles AS p;

    v_total := coalesce(cardinality(v_participantes), 0);

    IF v_total < 2 THEN
      RETURN QUERY SELECT
        'participantes_insuficientes'::text,
        NULL::text,
        ARRAY[]::text[],
        v_total,
        ARRAY[]::text[];
      RETURN;
    END IF;

    SELECT r.perfil_a, r.perfil_b
      INTO v_par_a, v_par_b
      FROM public.restricciones_amigo_secreto AS r;

    IF NOT FOUND THEN
      RAISE EXCEPTION
        'El sorteo aún no está disponible. Avisa al administrador.';
    END IF;

    v_restringido := v_par_a = ANY (v_participantes)
                 AND v_par_b = ANY (v_participantes);

    IF v_restringido AND v_total < 4 THEN
      RAISE EXCEPTION
        'No se puede sortear con las reglas actuales: se necesitan al menos 4 participantes.';
    END IF;

    -- El sorteo es un único ciclo: cada persona le regala a la siguiente del
    -- orden y la última a la primera, así nadie se queda a sí mismo.
    -- Si aplica la restricción, B se deja fuera del barajado y se reinserta
    -- en un hueco que no toque a A; así no quedan contiguos en ningún sentido
    -- y cada ciclo válido sigue teniendo la misma probabilidad.
    IF v_restringido THEN
      SELECT array_agg(p ORDER BY p)
        INTO v_orden
        FROM unnest(v_participantes) AS p
       WHERE p <> v_par_b;
    ELSE
      v_orden := v_participantes;
    END IF;

    -- Fisher-Yates.
    FOR v_indice IN REVERSE cardinality(v_orden)..2 LOOP
      v_intercambio := floor(pg_catalog.random() * v_indice)::integer + 1;
      v_temporal := v_orden[v_indice];
      v_orden[v_indice] := v_orden[v_intercambio];
      v_orden[v_intercambio] := v_temporal;
    END LOOP;

    IF v_restringido THEN
      -- El hueco k queda entre v_orden[k] y el siguiente (circular).
      SELECT array_agg(k ORDER BY k)
        INTO v_permitidos
        FROM generate_series(1, cardinality(v_orden)) AS k
       WHERE v_orden[k] <> v_par_a
         AND v_orden[k % cardinality(v_orden) + 1] <> v_par_a;

      v_intercambio := v_permitidos[
        floor(pg_catalog.random() * cardinality(v_permitidos))::integer + 1
      ];
      v_orden := v_orden[1:v_intercambio]
              || v_par_b
              || v_orden[v_intercambio + 1:cardinality(v_orden)];
    END IF;

    v_participantes := v_orden;
    v_destinatarios := v_orden[2:v_total] || v_orden[1];

    FOR v_indice IN 1..v_total LOOP
      SELECT
        coalesce(p.nombre, 'Sin nombre'),
        coalesce(
          array_agg(r.descripcion_regalo ORDER BY r.descripcion_regalo)
            FILTER (WHERE r.regalo_id IS NOT NULL),
          ARRAY[]::text[]
        )
        INTO v_nombre, v_regalos
        FROM (SELECT v_destinatarios[v_indice] AS id) AS destino
        LEFT JOIN public.perfiles AS p ON p.id = destino.id
        LEFT JOIN public.wishlist AS w ON w.perfil_id = p.id
        LEFT JOIN public.regalo AS r ON r.wishlist_id = w.wishlist_id
        GROUP BY p.nombre;

      INSERT INTO public.asignaciones_amigo_secreto (
        intercambio_id,
        dador_id,
        destinatario_id,
        nombre_destinatario,
        regalos_destinatario
      )
      VALUES (
        v_intercambio_id,
        v_participantes[v_indice],
        v_destinatarios[v_indice],
        coalesce(v_nombre, 'Sin nombre'),
        coalesce(v_regalos, ARRAY[]::text[])
      );
    END LOOP;

    UPDATE public.intercambios_amigo_secreto
       SET congelado_en = pg_catalog.clock_timestamp()
     WHERE intercambio_id = v_intercambio_id;
  END IF;

  SELECT
    count(*)::integer,
    coalesce(
      array_agg(a.nombre_destinatario ORDER BY a.nombre_destinatario, a.dador_id),
      ARRAY[]::text[]
    )
    INTO v_total, v_candidatos
    FROM public.asignaciones_amigo_secreto AS a
   WHERE a.intercambio_id = v_intercambio_id;

  UPDATE public.asignaciones_amigo_secreto AS a
     SET revelado_en = coalesce(a.revelado_en, pg_catalog.clock_timestamp())
   WHERE a.intercambio_id = v_intercambio_id
     AND a.dador_id = v_usuario;

  RETURN QUERY
    SELECT
      'asignado'::text,
      a.nombre_destinatario,
      a.regalos_destinatario,
      v_total,
      v_candidatos
    FROM public.asignaciones_amigo_secreto AS a
    WHERE a.intercambio_id = v_intercambio_id
      AND a.dador_id = v_usuario;

  IF NOT FOUND THEN
    RETURN QUERY SELECT
      'fuera_del_intercambio'::text,
      NULL::text,
      ARRAY[]::text[],
      v_total,
      ARRAY[]::text[];
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.consultar_mi_asignacion_amigo_secreto()
RETURNS TABLE (
  estado text,
  nombre_destinatario text,
  regalos_destinatario text[],
  participantes integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_usuario uuid := auth.uid();
  v_intercambio_id uuid;
  v_congelado_en timestamptz;
  v_total integer;
BEGIN
  IF v_usuario IS NULL THEN
    RAISE EXCEPTION USING
      ERRCODE = '28000',
      MESSAGE = 'Debes iniciar sesión para consultar tu amigo secreto.';
  END IF;

  SELECT ia.intercambio_id, ia.congelado_en
    INTO v_intercambio_id, v_congelado_en
    FROM public.intercambios_amigo_secreto AS ia
   WHERE ia.actual;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No se encontró la configuración del intercambio actual.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM public.perfiles AS p
     WHERE p.id = v_usuario
  ) THEN
    RETURN QUERY SELECT
      'perfil_pendiente'::text,
      NULL::text,
      ARRAY[]::text[],
      0;
    RETURN;
  END IF;

  SELECT count(*)::integer
    INTO v_total
    FROM public.asignaciones_amigo_secreto AS a
   WHERE a.intercambio_id = v_intercambio_id;

  IF v_congelado_en IS NULL THEN
    RETURN QUERY SELECT
      'sin_revelar'::text,
      NULL::text,
      ARRAY[]::text[],
      v_total;
    RETURN;
  END IF;

  RETURN QUERY
    SELECT
      'asignado'::text,
      a.nombre_destinatario,
      a.regalos_destinatario,
      v_total
    FROM public.asignaciones_amigo_secreto AS a
    WHERE a.intercambio_id = v_intercambio_id
      AND a.dador_id = v_usuario
      AND a.revelado_en IS NOT NULL;

  IF FOUND THEN
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1
      FROM public.asignaciones_amigo_secreto AS a
     WHERE a.intercambio_id = v_intercambio_id
       AND a.dador_id = v_usuario
  ) THEN
    RETURN QUERY SELECT
      'sin_revelar'::text,
      NULL::text,
      ARRAY[]::text[],
      v_total;
  ELSE
    RETURN QUERY SELECT
      'fuera_del_intercambio'::text,
      NULL::text,
      ARRAY[]::text[],
      v_total;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_own_account()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_usuario uuid := auth.uid();
  v_alias uuid;
BEGIN
  IF v_usuario IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  PERFORM 1
    FROM public.intercambios_amigo_secreto AS ia
   WHERE ia.actual
   FOR UPDATE;

  LOOP
    v_alias := pg_catalog.gen_random_uuid();
    EXIT WHEN NOT EXISTS (
      SELECT 1
        FROM public.asignaciones_amigo_secreto AS a
       WHERE a.dador_id = v_alias
          OR a.destinatario_id = v_alias
    ) AND NOT EXISTS (
      SELECT 1
        FROM public.perfiles AS p
       WHERE p.id = v_alias
    );
  END LOOP;

  -- Deleting only the giver must not erase the surviving recipient's snapshot.
  UPDATE public.asignaciones_amigo_secreto AS a
     SET dador_id = CASE
           WHEN a.dador_id = v_usuario THEN v_alias
           ELSE a.dador_id
         END,
         destinatario_id = CASE
           WHEN a.destinatario_id = v_usuario THEN v_alias
           ELSE a.destinatario_id
         END,
         nombre_destinatario = CASE
           WHEN a.destinatario_id = v_usuario
             THEN 'Participante eliminado'
           ELSE a.nombre_destinatario
         END,
         regalos_destinatario = CASE
           WHEN a.destinatario_id = v_usuario
             THEN ARRAY[]::text[]
           ELSE a.regalos_destinatario
         END
   WHERE a.dador_id = v_usuario
      OR a.destinatario_id = v_usuario;

  DELETE FROM auth.users WHERE id = v_usuario;
END;
$$;

REVOKE ALL ON FUNCTION public.descubrir_amigo_secreto() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.descubrir_amigo_secreto() TO authenticated;

REVOKE ALL ON FUNCTION public.consultar_mi_asignacion_amigo_secreto() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.consultar_mi_asignacion_amigo_secreto() TO authenticated;

REVOKE ALL ON FUNCTION public.delete_own_account() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.delete_own_account() TO authenticated;
