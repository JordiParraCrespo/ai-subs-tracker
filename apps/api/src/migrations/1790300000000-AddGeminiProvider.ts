import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Lets `provider_account` hold Google AI subscriptions (`gemini`): Plus, Pro
 * and the two Ultra tiers, used for coding through Antigravity CLI. Added by
 * hand like Z.AI's, since the CLI keeps its login in the OS keyring and Google
 * documents no usage API. The provider CHECK is swapped in one statement, as
 * `AddGrokProvider` did; the table holds a handful of rows per person, so the
 * scan under its lock is brief.
 */
export class AddGeminiProvider1790300000000 implements MigrationInterface {
  name = 'AddGeminiProvider1790300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "provider_account"
        DROP CONSTRAINT "CHK_provider_account_provider",
        ADD CONSTRAINT "CHK_provider_account_provider"
          CHECK ("provider" IN ('claude-code', 'codex', 'grok', 'zai', 'bigmodel', 'gemini'))
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Google AI accounts cannot satisfy the narrower check; they go with it.
    await queryRunner.query(`DELETE FROM "provider_account" WHERE "provider" = 'gemini'`);
    await queryRunner.query(`
      ALTER TABLE "provider_account"
        DROP CONSTRAINT "CHK_provider_account_provider",
        ADD CONSTRAINT "CHK_provider_account_provider"
          CHECK ("provider" IN ('claude-code', 'codex', 'grok', 'zai', 'bigmodel'))
    `);
  }
}
