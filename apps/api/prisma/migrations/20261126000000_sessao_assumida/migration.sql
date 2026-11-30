-- A1.7: enquanto a pessoa assume a sessão pelo VS Code, a sessão não age.
ALTER TABLE "agent_sessions"
  ADD COLUMN IF NOT EXISTS "assumida_por" TEXT,
  ADD COLUMN IF NOT EXISTS "assumida_em" TIMESTAMP(3);
