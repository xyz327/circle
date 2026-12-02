export interface RpcRequest {
  id: string;
  method: string;
  params?: Record<string, unknown>;
}

export interface RpcOk {
  id: string;
  ok: true;
  result?: unknown;
}

export interface RpcErr {
  id: string;
  ok: false;
  error: string;
}

export type RpcResponse = RpcOk | RpcErr;
