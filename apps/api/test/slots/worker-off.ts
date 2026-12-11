/**
 * Imported first by slots e2e specs: runs before AppModule's ConditionalModule checks
 * RUN_WORKER_IN_API, so no BullMQ processor (and no boot-time generate-slots run) races the
 * assertions. dotenv never overrides a variable that is already set.
 */
process.env.RUN_WORKER_IN_API = 'false';
