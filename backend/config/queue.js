const path = require('path');
const IORedis = require('ioredis');
const { Queue } = require('bullmq');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const RECHARGE_QUEUE_NAME = 'recharge-exchange';

const connection = new IORedis({
  host: process.env.REDIS_HOST || '127.0.0.1',
  port: Number(process.env.REDIS_PORT) || 6379,
  maxRetriesPerRequest: null,
});

const rechargeQueue = new Queue(RECHARGE_QUEUE_NAME, {
  connection,
  defaultJobOptions: {
    attempts: 1,
    removeOnComplete: 1000,
    removeOnFail: 1000,
  },
});

module.exports = {
  connection,
  rechargeQueue,
  RECHARGE_QUEUE_NAME,
};
