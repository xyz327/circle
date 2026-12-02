import type { IncomingMessage } from "../types.ts";
import { chatKey } from "../util.ts";
import { BaseRunner } from "./base.ts";

/**
 * runType "parallel": every DM / group / group-topic gets its own logicalKey.
 */
export class ParallelRunner extends BaseRunner {
  protected keyOf(msg: IncomingMessage): string {
    return chatKey(msg);
  }
}
