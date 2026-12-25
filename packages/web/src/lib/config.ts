export const APP_CONFIG = {
  apiBaseUrl: ((import.meta.env.VITE_API_BASE_URL as string | undefined) ?? "/api/v1").replace(/\/+$/, ""),
  chainId: Number(import.meta.env.VITE_CHAIN_ID ?? 97),
  chainIdHex: "0x61",
  networkName: "BNB Smart Chain Testnet",
  networkShort: "BSC Testnet",
  rpcUrl: (import.meta.env.VITE_BSC_RPC_URL as string | undefined) || "https://data-seed-prebsc-2-s1.bnbchain.org:8545",
  explorerUrl: ((import.meta.env.VITE_EXPLORER_URL as string | undefined) || "https://testnet.bscscan.com").replace(/\/+$/, ""),
  /** Shared BSC Testnet deployment (packages/contracts/deployments/97.json) — public addresses only. */
  sharedContracts: {
    payrollVault: (import.meta.env.VITE_PAYROLL_VAULT_ADDRESS as string | undefined) || "0xCb20C1bb396Fb79577442E2F2E531359C2c20BE0",
    invoicePay: (import.meta.env.VITE_INVOICE_PAY_ADDRESS as string | undefined) || "0x4F94aB1Dc538bAF566F360e4f2Bdcce9189C7ef3",
    complianceAcl: (import.meta.env.VITE_COMPLIANCE_ACL_ADDRESS as string | undefined) || "0xe3a1fE69190D98E407180375305F69F0A4ead964",
  },
  tokens: {
    confidentialSymbol: "cUSDCMock",
    underlyingSymbol: "USDCMock",
    confidential: "0xbD875FBC6048461f703691793049Da082CeF9e78",
    underlying: "0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC",
    wrapperRegistry: "0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43",
  },
} as const;

export const COUNTRIES = [
  { code: "NG", name: "Nigeria" },
  { code: "KE", name: "Kenya" },
  { code: "GH", name: "Ghana" },
  { code: "ZA", name: "South Africa" },
  { code: "RW", name: "Rwanda" },
  { code: "TZ", name: "Tanzania" },
  { code: "UG", name: "Uganda" },
  { code: "SN", name: "Senegal" },
  { code: "CI", name: "Côte d'Ivoire" },
  { code: "CM", name: "Cameroon" },
  { code: "EG", name: "Egypt" },
  { code: "MA", name: "Morocco" },
  { code: "ZM", name: "Zambia" },
  { code: "ZW", name: "Zimbabwe" },
  { code: "BW", name: "Botswana" },
  { code: "NA", name: "Namibia" },
  { code: "ET", name: "Ethiopia" },
] as const;

export const TAX_TEMPLATES = [
  { code: "NG_PAYE", label: "Nigeria PAYE", hint: "Statutory PAYE withheld from gross pay" },
  { code: "KE_PAYE", label: "Kenya PAYE", hint: "Statutory PAYE withheld from gross pay" },
  { code: "GH_PAYE", label: "Ghana PAYE", hint: "Statutory PAYE withheld from gross pay" },
  { code: "CONTRACTOR_0", label: "Contractor (0%)", hint: "No PAYE withheld on contractor pay" },
] as const;
