import type { components } from "../../api/schema";

import { resolveExecutionRoute, type ExecutionPolicy } from "../lib/execution-routing";
import type { TeamProvider } from "../lib/workforce-routing";
export function executionRouteFixture({body}:{body:components["schemas"]["ExecutionpolicyRouteRequest"]}) {
 try {
  const policy:ExecutionPolicy={
   ...(body.policy.provider?{provider:body.policy.provider as TeamProvider}:{}),
   ...(body.policy.model?.id?{model:{provider:body.policy.model.provider as TeamProvider,id:body.policy.model.id}}:{}),
   ...(body.policy.effort?{effort:body.policy.effort}:{}),
  };
  return {data:resolveExecutionRoute(body.text,body.provider as TeamProvider,body.models.map(m=>({...m,displayName:m.id})),{model:body.currentModel},policy)};
 }catch{return {error:{message:"No advertised model satisfies execution policy"}};}
}
