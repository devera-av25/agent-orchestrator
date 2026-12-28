import { describe, expect, it } from "vitest";
import { teamChatMessages } from "./ProjectTeamChat";
import type { components } from "../../api/schema";

type Snapshot = components["schemas"]["ConversationSnapshotResponse"];
const msg = (id: string, turnId: string, role: "user" | "assistant", clientMessageId?: string) => ({ id, turnId, role, clientMessageId } as Snapshot["messages"][number]);
describe("team chat projection", () => {
	it("isolates explicitly addressed group and direct turns, including incomplete older pages", () => {
		const snapshot = { messages: [
			msg("1", "a", "user", "ao-team-group-uuid"),
			msg("2", "a", "assistant"),
			msg("3", "b", "user", "ao-team-dm-uuid"),
			msg("4", "b", "assistant"),
			msg("5", "c", "assistant"),
			msg("6", "d", "user"),
			msg("7", "d", "assistant"),
		] } as Snapshot;
		expect(teamChatMessages(snapshot, true).map((m) => m.id)).toEqual(["1", "2"]);
		expect(teamChatMessages(snapshot, false).map((m) => m.id)).toEqual(["3", "4"]);
	});
});
