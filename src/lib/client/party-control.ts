import type { PartyControl } from '#lib/server/together.ts';

export async function sendPartyControl(base: string, command: PartyControl): Promise<string | null> {
	try {
		const response = await fetch(`${base}/control`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(command)
		});
		if (response.ok) return null;
		const body = await response.json().catch(() => null);
		return body?.message ?? 'The party control could not be applied.';
	} catch {
		return 'The party control could not be sent. Check your connection.';
	}
}
