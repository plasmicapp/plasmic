import { MigrationInterface, QueryRunner } from "typeorm";

export class IndexStripeCustomer1797414332000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(
      'CREATE INDEX "team_stripe_customer" ON "team" ("stripeCustomerId") WHERE "stripeCustomerId" IS NOT NULL',
    );
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query('DROP INDEX "team_stripe_customer"');
  }
}
