/** The message sink of the prepared stack (see src/test/stack/sink.ts) and its rate limits. */
export {
  codesFor,
  nextSmsPhone,
  sinkMessages,
  sinkToken,
  type SinkMessage,
} from '../../src/test/stack/sink';
export { discardStaleMail, resetFunctionLimits } from '../../src/test/stack/limits';
