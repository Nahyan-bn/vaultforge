-- ============================================================================
-- VaultForge Phase 3: Zero-Knowledge Encrypted Cloud Sync Schema & RLS
-- ============================================================================

-- 1. Encrypted Vault Table (one atomic row per authenticated user)
CREATE TABLE IF NOT EXISTS public.user_vaults (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  vault_id text NOT NULL CHECK (char_length(vault_id) BETWEEN 1 AND 128),
  primary_wrapped_dek jsonb NOT NULL CHECK (jsonb_typeof(primary_wrapped_dek) = 'object'),
  recovery_wrapped_dek jsonb CHECK (
    recovery_wrapped_dek IS NULL OR jsonb_typeof(recovery_wrapped_dek) = 'object'
  ),
  salt_hex text NOT NULL CHECK (char_length(salt_hex) BETWEEN 32 AND 256),
  kdf_params jsonb NOT NULL CHECK (jsonb_typeof(kdf_params) = 'object'),
  envelope_version bigint NOT NULL DEFAULT 1 CHECK (envelope_version >= 1),
  recovery_version bigint NOT NULL DEFAULT 1 CHECK (recovery_version >= 1),
  revision bigint NOT NULL DEFAULT 1 CHECK (revision >= 1),
  schema_version integer NOT NULL CHECK (schema_version >= 1),
  ciphertext text NOT NULL CHECK (octet_length(ciphertext) <= 5242880),
  nonce text NOT NULL CHECK (char_length(nonce) BETWEEN 16 AND 128),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 2. Explicit privilege revocation & least-privilege grants
REVOKE ALL ON TABLE public.user_vaults FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.user_vaults TO authenticated;

-- 3. Private schema & SECURITY DEFINER MFA AAL2 helper
-- (authenticated does not have SELECT privilege on auth.mfa_factors directly)
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA private TO authenticated;

CREATE OR REPLACE FUNCTION private.mfa_aal_satisfied()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    (SELECT auth.uid()) IS NOT NULL
    AND (
      NOT EXISTS (
        SELECT 1
        FROM auth.mfa_factors
        WHERE user_id = (SELECT auth.uid())
          AND status = 'verified'
      )
      OR (SELECT auth.jwt()->>'aal') = 'aal2'
    );
$$;

REVOKE ALL ON FUNCTION private.mfa_aal_satisfied() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.mfa_aal_satisfied() TO authenticated;

-- 4. Row Level Security (forced even for table owners unless bypassed by superuser)
ALTER TABLE public.user_vaults ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_vaults FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "user_vaults_select_own" ON public.user_vaults;
CREATE POLICY "user_vaults_select_own"
  ON public.user_vaults
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "user_vaults_insert_own" ON public.user_vaults;
CREATE POLICY "user_vaults_insert_own"
  ON public.user_vaults
  FOR INSERT
  TO authenticated
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "user_vaults_update_own" ON public.user_vaults;
CREATE POLICY "user_vaults_update_own"
  ON public.user_vaults
  FOR UPDATE
  TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "user_vaults_delete_own" ON public.user_vaults;
CREATE POLICY "user_vaults_delete_own"
  ON public.user_vaults
  FOR DELETE
  TO authenticated
  USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "user_vaults_require_mfa_aal2" ON public.user_vaults;
CREATE POLICY "user_vaults_require_mfa_aal2"
  ON public.user_vaults
  AS RESTRICTIVE
  FOR ALL
  TO authenticated
  USING ((SELECT private.mfa_aal_satisfied()))
  WITH CHECK ((SELECT private.mfa_aal_satisfied()));

-- 5. Atomic Server-Side Revision Compare-and-Swap (CAS) RPC
-- Executed as SECURITY INVOKER so RLS + restrictive MFA AAL2 policy apply to the caller.
CREATE OR REPLACE FUNCTION public.push_vault_revision(
  p_expected_revision bigint,
  p_vault_id text,
  p_primary_wrapped_dek jsonb,
  p_recovery_wrapped_dek jsonb,
  p_salt_hex text,
  p_kdf_params jsonb,
  p_envelope_version bigint,
  p_recovery_version bigint,
  p_schema_version integer,
  p_ciphertext text,
  p_nonce text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_new_revision bigint;
  v_new_envelope_version bigint;
  v_new_recovery_version bigint;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('status', 'unauthorized');
  END IF;

  IF NOT (SELECT private.mfa_aal_satisfied()) THEN
    RETURN jsonb_build_object('status', 'mfa_required');
  END IF;

  -- Input validation matching table CHECK constraints
  IF p_vault_id IS NULL OR char_length(p_vault_id) NOT BETWEEN 1 AND 128 THEN
    RAISE EXCEPTION 'Invalid vault_id';
  END IF;
  IF p_primary_wrapped_dek IS NULL OR jsonb_typeof(p_primary_wrapped_dek) <> 'object' THEN
    RAISE EXCEPTION 'Invalid primary_wrapped_dek';
  END IF;
  IF p_recovery_wrapped_dek IS NOT NULL AND jsonb_typeof(p_recovery_wrapped_dek) <> 'object' THEN
    RAISE EXCEPTION 'Invalid recovery_wrapped_dek';
  END IF;
  IF p_salt_hex IS NULL OR char_length(p_salt_hex) NOT BETWEEN 32 AND 256 THEN
    RAISE EXCEPTION 'Invalid salt_hex';
  END IF;
  IF p_kdf_params IS NULL OR jsonb_typeof(p_kdf_params) <> 'object' THEN
    RAISE EXCEPTION 'Invalid kdf_params';
  END IF;
  IF p_envelope_version IS NULL OR p_envelope_version < 1 THEN
    RAISE EXCEPTION 'Invalid envelope_version';
  END IF;
  IF p_recovery_version IS NULL OR p_recovery_version < 1 THEN
    RAISE EXCEPTION 'Invalid recovery_version';
  END IF;
  IF p_schema_version IS NULL OR p_schema_version < 1 THEN
    RAISE EXCEPTION 'Invalid schema_version';
  END IF;
  IF p_ciphertext IS NULL OR octet_length(p_ciphertext) > 5242880 THEN
    RAISE EXCEPTION 'Ciphertext exceeds 5 MB limit';
  END IF;
  IF p_nonce IS NULL OR char_length(p_nonce) NOT BETWEEN 16 AND 128 THEN
    RAISE EXCEPTION 'Invalid nonce';
  END IF;

  IF p_expected_revision = 0 THEN
    BEGIN
      INSERT INTO public.user_vaults (
        user_id,
        vault_id,
        primary_wrapped_dek,
        recovery_wrapped_dek,
        salt_hex,
        kdf_params,
        envelope_version,
        recovery_version,
        revision,
        schema_version,
        ciphertext,
        nonce,
        updated_at
      )
      VALUES (
        v_uid,
        p_vault_id,
        p_primary_wrapped_dek,
        p_recovery_wrapped_dek,
        p_salt_hex,
        p_kdf_params,
        p_envelope_version,
        p_recovery_version,
        1,
        p_schema_version,
        p_ciphertext,
        p_nonce,
        now()
      )
      RETURNING revision, envelope_version, recovery_version
      INTO v_new_revision, v_new_envelope_version, v_new_recovery_version;

      RETURN jsonb_build_object(
        'status', 'ok',
        'revision', v_new_revision,
        'envelope_version', v_new_envelope_version,
        'recovery_version', v_new_recovery_version
      );
    EXCEPTION
      WHEN unique_violation THEN
        RETURN jsonb_build_object('status', 'conflict');
      WHEN insufficient_privilege THEN
        RETURN jsonb_build_object('status', 'mfa_required');
    END;
  ELSIF p_expected_revision > 0 THEN
    BEGIN
      UPDATE public.user_vaults
      SET
        vault_id = p_vault_id,
        primary_wrapped_dek = p_primary_wrapped_dek,
        recovery_wrapped_dek = p_recovery_wrapped_dek,
        salt_hex = p_salt_hex,
        kdf_params = p_kdf_params,
        envelope_version = p_envelope_version,
        recovery_version = p_recovery_version,
        schema_version = p_schema_version,
        ciphertext = p_ciphertext,
        nonce = p_nonce,
        revision = p_expected_revision + 1,
        updated_at = now()
      WHERE user_id = v_uid
        AND revision = p_expected_revision
        AND (
          p_envelope_version > envelope_version
          OR (
            p_envelope_version = envelope_version
            AND vault_id = p_vault_id
            AND salt_hex = p_salt_hex
            AND kdf_params = p_kdf_params
            AND primary_wrapped_dek = p_primary_wrapped_dek
          )
        )
        AND (
          p_recovery_version > recovery_version
          OR (
            p_recovery_version = recovery_version
            AND recovery_wrapped_dek IS NOT DISTINCT FROM p_recovery_wrapped_dek
          )
        )
      RETURNING revision, envelope_version, recovery_version
      INTO v_new_revision, v_new_envelope_version, v_new_recovery_version;

      IF FOUND THEN
        RETURN jsonb_build_object(
          'status', 'ok',
          'revision', v_new_revision,
          'envelope_version', v_new_envelope_version,
          'recovery_version', v_new_recovery_version
        );
      END IF;

      RETURN jsonb_build_object('status', 'conflict');
    EXCEPTION
      WHEN insufficient_privilege THEN
        RETURN jsonb_build_object('status', 'mfa_required');
    END;
  ELSE
    RAISE EXCEPTION 'Invalid expected_revision';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.push_vault_revision(
  bigint, text, jsonb, jsonb, text, jsonb, bigint, bigint, integer, text, text
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.push_vault_revision(
  bigint, text, jsonb, jsonb, text, jsonb, bigint, bigint, integer, text, text
) TO authenticated;
