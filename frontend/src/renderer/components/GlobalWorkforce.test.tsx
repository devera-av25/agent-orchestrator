import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { executionPolicyFixture } from "../test/execution-policy-fixture";
import { GlobalWorkforce } from "./GlobalWorkforce";
import { effectiveExecutionPolicy } from "../lib/execution-routing";

const mocks = vi.hoisted(()=>({get:vi.fn(),put:vi.fn(),post:vi.fn()}));
vi.mock("../lib/api-client",async original=>({
	...await original<typeof import("../lib/api-client")>(),
	apiClient:{GET:mocks.get,PUT:mocks.put,POST:(route:string,options:Parameters<typeof executionPolicyFixture>[0])=>route==="/api/v1/settings/execution-policy"?Promise.resolve(executionPolicyFixture(options)):mocks.post(route,options)},
}));
const mount = () => render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><GlobalWorkforce/></QueryClientProvider>);
beforeEach(()=>{
	localStorage.clear();
	mocks.get.mockReset().mockImplementation(async (route:string)=>route==="/api/v1/settings/workforce"
		? {data:{members:[{id:"dev",name:"AI Developer",role:"Developer"}],revision:"1"}}
		: route==="/api/v1/settings/api-providers" ? {data:{providers:[]}} : {data:{models:[{id:"full",label:"Full",efforts:["low","high"]}]}});
	mocks.put.mockReset();
	mocks.post.mockReset();
});
it("shows workforce defaults without selecting an identity, inherits independently, and persists on remount",async()=>{
	const view=mount();
	const root=screen.getByText("Global execution defaults").parentElement!;
	const selects=()=>within(root).getAllByRole("combobox");
	expect(selects()[0]).toHaveValue("__dynamic");
	expect(selects()[2]).toHaveValue("__dynamic");
	expect(selects()[3]).toHaveValue("__dynamic");
	await within(root).findByRole("option",{name:"Locked · high"});
	await waitFor(()=>expect(selects()[3]).toBeEnabled());
 fireEvent.change(selects()[3],{target:{value:"high"}});
 await waitFor(()=>expect(effectiveExecutionPolicy("project-b","other")).toEqual({effort:"high"}));
	fireEvent.click(await screen.findByRole("button",{name:"AI Developer"}));
	const agent=screen.getByText("Execution policy").parentElement!;
	const agentSelects=()=>within(agent).getAllByRole("combobox");
	expect(agentSelects()[0]).toHaveValue("__inherit");
	expect(agentSelects()[2]).toHaveValue("__inherit");
	expect(agentSelects()[3]).toHaveValue("__inherit");
	expect(within(agent).getByRole("option",{name:"Inherit · Locked high"})).toBeInTheDocument();
	await waitFor(()=>expect(agentSelects()[3]).toBeEnabled());
 fireEvent.change(agentSelects()[3],{target:{value:"__dynamic"}});
 await waitFor(()=>expect(effectiveExecutionPolicy("project-a","dev")).toEqual({}));
	expect(effectiveExecutionPolicy("project-b","other")).toEqual({effort:"high"});
	view.unmount();
	mount();
	const restored=screen.getByText("Global execution defaults").parentElement!;
	expect(within(restored).getAllByRole("combobox")[3]).toHaveValue("high");
	fireEvent.click(await screen.findByRole("button",{name:"AI Developer"}));
	const restoredAgent=screen.getByText("Execution policy").parentElement!;
	expect(within(restoredAgent).getAllByRole("combobox")[3]).toHaveValue("__dynamic");
	await waitFor(()=>expect(within(restoredAgent).getByRole("button",{name:"Reset / inherit"})).toBeEnabled());
 fireEvent.click(within(restoredAgent).getByRole("button",{name:"Reset / inherit"}));
 await waitFor(()=>expect(effectiveExecutionPolicy("project-a","dev")).toEqual({effort:"high"}));
	await waitFor(()=>expect(within(restored).getByRole("button",{name:"Reset to Dynamic"})).toBeEnabled());
 fireEvent.click(within(restored).getByRole("button",{name:"Reset to Dynamic"}));
 await waitFor(()=>expect(effectiveExecutionPolicy("project-a","dev")).toEqual({}));
	expect(mocks.put).not.toHaveBeenCalled();
	expect(mocks.post).not.toHaveBeenCalled();
});
