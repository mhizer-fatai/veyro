/** The payroll app, once it is here. It is large, because it brings the wallet and encryption code. */
export let app: typeof import("../App") | undefined;
export const loadApp = async () => (app = await import("../App"));
