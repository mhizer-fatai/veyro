const codes = "AE AO AR AT AU BB BD BE BF BG BI BJ BO BR BS BW CA CD CF CG CH CI CL CM CN CO CR CV CY CZ DE DJ DK DO DZ EC EE EG ER ES ET FI FR GA GB GE GH GM GN GQ GR GT GW HK HN HR HU ID IE IL IN IS IT JM JO JP KE KH KM KR KW KZ LB LK LR LS LT LU LV LY MA MD MG ML MM MR MT MU MW MX MY MZ NA NE NG NI NL NO NP NZ OM PA PE PH PK PL PT PY QA RO RS RW SA SC SD SE SG SI SK SL SN SO SS ST SV SZ TD TG TH TN TR TT TW TZ UA UG US UY UZ VN YE ZA ZM ZW".split(" ");
const names = new Intl.DisplayNames(["en"], { type: "region" });
export const countryName = (code: string) => names.of(code) ?? code;
export const countries = codes.map((code) => ({ code, name: countryName(code) })).sort((a, b) => a.name.localeCompare(b.name));
