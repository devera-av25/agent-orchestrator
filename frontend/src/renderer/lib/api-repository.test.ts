import { describe, expect, it } from "vitest";
import { apiRepositoryRequest, splitRepositoryResponse, repositoryAuditMarker } from "./api-repository";
describe("API repository permission composer", () => {
  it("does not grant repository access by default", () => expect(apiRepositoryRequest(" hello ", {})).toBe("hello"));
  it("serializes the explicit isolated grant and independent reviewer", () => {
    const wire=apiRepositoryRequest("Fix", {mode:"execute",paths:"src/a.py\ntest_a.py",python:true,reviewer:"qa",reviewerProvider:"second"});
    expect(JSON.parse(wire!.split("\n")[0].slice(6))).toEqual({mode:"execute",files:["src/a.py","test_a.py"],checks:["git-diff-check","python-unittest"],reviewerId:"qa",reviewerProvider:"second"});
  });
  it("rejects missing, repeated and traversal paths", () => {
    for(const paths of ["","a\na","../a","/a","a\nb\nc\nd\ne"]) expect(apiRepositoryRequest("Fix",{mode:"execute",paths})).toBeUndefined();
  });
  it("does not carry execution permissions into read mode", () => expect(apiRepositoryRequest("Read",{mode:"read",paths:"a",python:true,reviewer:"qa"})).toBe('/repo {"mode":"read","files":["a"]}\nRead'));
  it("keeps audit expandable and preserves ordinary text", () => {
    expect(splitRepositoryResponse("ok")).toEqual({text:"ok"});
    const response="ok"+repositoryAuditMarker+'{"commit":"abc","reviewGate":"approved","patch":"+hello"}\n```';
    expect(splitRepositoryResponse(response)).toEqual({text:response});
    expect(splitRepositoryResponse(response,"a".repeat(64))).toMatchObject({text:"ok",gate:"approved",patch:"+hello"});
  });
});
