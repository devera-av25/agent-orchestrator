import type { components } from "../../api/schema";

type Request = components["schemas"]["ExecutionpolicyRequest"];
type Policy = components["schemas"]["ExecutionpolicyPolicy"];

// This fixture keeps existing chat tests focused on delivery. The Go tests
// exercise actual persistence and conflict handling; no provider is contacted.
export function executionPolicyFixture({ body }: {body:Request}) {
 const layers = {...body.legacy};
 if(body.edit) {
  const scope=body.edit.scope as keyof typeof layers;
  layers[scope]=body.edit.policy;
 }
 const effective:Policy={};
 for(const layer of [layers.workforce,layers.member,layers.project,body.message]) {
  if(layer.provider!==undefined) {if(layer.provider)effective.provider=layer.provider;else delete effective.provider;}
  if(layer.model!==undefined) {if(layer.model.id)effective.model=layer.model;else delete effective.model;}
  if(layer.effort!==undefined) {if(layer.effort)effective.effort=layer.effort;else delete effective.effort;}
 }
 return {data:{revision:"fixture",layers,effective,conflict:Boolean(effective.provider&&effective.model&&effective.provider!==effective.model.provider)}};
}
