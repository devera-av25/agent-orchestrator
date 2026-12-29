import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ProjectTeamWorkflow } from "./ProjectTeamWorkflow";
import type { components } from "../../api/schema";

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("../lib/api-client", async (original) => ({ ...await original<typeof import("../lib/api-client")>(), apiClient: { GET: mocks.get, POST: mocks.post } }));

describe("team knowledge probe", () => {

 it("refreshes only the chosen existing Architect and displays actual native counts", async () => {
  const member = {id:"a1",name:"Architect",role:"Plan"};
  const project = {id:"p1",config:{teamMembers:[member]}} as components["schemas"]["Project"];
  const session = {id:"p1-1",harness:"codex",teamMemberId:"a1",displayName:"Existing chat",displayStatus:"Idle"} as unknown as components["schemas"]["ControllersSessionView"];
  mocks.get.mockResolvedValue({data:{state:"idle",turnIds:[]}});
  mocks.post.mockResolvedValue({data:{inventoryKnown:true,advertised:true,callSucceeded:true,nodes:5,edges:4,detail:"Native call succeeded"}});
  const qc = new QueryClient({defaultOptions:{queries:{retry:false}}});
  const view=render(<QueryClientProvider client={qc}><ProjectTeamWorkflow project={project} sessions={[session]}/></QueryClientProvider>);
  const picker=screen.getByLabelText("Architect conversation");
  await waitFor(()=>expect(picker).toBeEnabled());
  fireEvent.change(picker,{target:{value:"p1-1"}});
  fireEvent.click(screen.getByRole("button",{name:"Refresh and test Architect knowledge (no model turn)"}));
  await screen.findByText("Nodes: 5 · Edges: 4");
  expect(mocks.post).toHaveBeenCalledExactlyOnceWith("/api/v1/sessions/{sessionId}/team-knowledge/probe",{params:{path:{sessionId:"p1-1"}}});
  mocks.post.mockResolvedValueOnce({error:{error:{message:"Native chat controller is recovering"}}});
  await waitFor(()=>expect(screen.getByRole("button",{name:"Refresh and test Architect knowledge (no model turn)"})).toBeEnabled());
  fireEvent.click(screen.getByRole("button",{name:"Refresh and test Architect knowledge (no model turn)"}));
  await screen.findByText("Native chat controller is recovering");
  expect(screen.queryByText("Nodes: 5 · Edges: 4")).toBeNull();
  view.unmount();qc.clear();
 });
});
