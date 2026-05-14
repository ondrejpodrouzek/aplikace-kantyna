ALTER TABLE "user" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "user_tenant_isolation" ON "user" AS PERMISSIVE FOR ALL TO public USING (
  (tenant_id IS NOT NULL AND tenant_id::text = current_setting('app.tenant_id', true))
  OR current_setting('app.role', true) IN ('bootstrap', 'operator', 'superadmin')
) WITH CHECK (
  (tenant_id IS NOT NULL AND tenant_id::text = current_setting('app.tenant_id', true))
  OR current_setting('app.role', true) IN ('bootstrap', 'operator', 'superadmin')
);