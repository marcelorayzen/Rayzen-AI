-- A1.6: a rotina pausa sozinha depois de N falhas seguidas, e diz por quê.
ALTER TABLE "rotinas"
  ADD COLUMN IF NOT EXISTS "pausa_motivo" TEXT,
  ADD COLUMN IF NOT EXISTS "retomada_em" TIMESTAMP(3);
