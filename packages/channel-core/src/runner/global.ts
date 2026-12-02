import type { IncomingMessage } from "../types.ts";
import { BaseRunner } from "./base.ts";

const SHARED_KEY = "shared";

/**
 * runType "global": every chat collapses onto one shared logicalKey.
 */
export class GlobalRunner extends BaseRunner {
  protected keyOf(_msg: IncomingMessage): string {
    return SHARED_KEY;
  }
}
