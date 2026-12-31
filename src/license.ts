/** The upgrade is checked on this device only. Nothing is sent anywhere. */
const CODE_HASH = "1c8dcdad7896eb63a0a3ef8bd1126932194b949634e4b99e5adf5ae4ee9558c0";

export async function isValidCode(code: string): Promise<boolean> {
	const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, "");
	if (clean.length < 16) return false;
	const bytes = new TextEncoder().encode(`client-timesheets:${clean}`);
	const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
	return [...digest].map((b) => b.toString(16).padStart(2, "0")).join("") === CODE_HASH;
}
