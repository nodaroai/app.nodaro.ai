/**
 * The states and provinces of the countries whose people live by several
 * clocks, by country and time zone (the second half of an ISO 3166-2 code). A
 * state with two clocks has the one most of its people live by.
 */
const REGIONS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  US: {
    "America/Chicago": "AL AR IL IA KS LA MN MS MO NE ND OK SD TN TX WI",
    "America/New_York": "CT DE DC FL GA KY ME MD MA NH NJ NY NC OH PA RI SC VT VA WV",
    "America/Denver": "CO MT NM UT WY",
    "America/Los_Angeles": "CA NV OR WA",
    "America/Anchorage": "AK",
    "America/Phoenix": "AZ",
    "America/Boise": "ID",
    "America/Indiana/Indianapolis": "IN",
    "America/Detroit": "MI",
    "Pacific/Honolulu": "HI",
  },
  CA: {
    "America/Edmonton": "AB NT",
    "America/Vancouver": "BC",
    "America/Winnipeg": "MB",
    "America/Moncton": "NB",
    "America/St_Johns": "NL",
    "America/Halifax": "NS PE",
    "America/Iqaluit": "NU",
    "America/Toronto": "ON QC",
    "America/Regina": "SK",
    "America/Whitehorse": "YT",
  },
  AU: {
    "Australia/Sydney": "ACT NSW",
    "Australia/Darwin": "NT",
    "Australia/Brisbane": "QLD",
    "Australia/Adelaide": "SA",
    "Australia/Hobart": "TAS",
    "Australia/Melbourne": "VIC",
    "Australia/Perth": "WA",
  },
  BR: {
    "America/Rio_Branco": "AC",
    "America/Maceio": "AL SE",
    "America/Belem": "AP PA",
    "America/Manaus": "AM",
    "America/Bahia": "BA",
    "America/Fortaleza": "CE MA PB PI RN",
    "America/Sao_Paulo": "DF ES GO MG PR RJ RS SC SP",
    "America/Cuiaba": "MT",
    "America/Campo_Grande": "MS",
    "America/Recife": "PE",
    "America/Porto_Velho": "RO",
    "America/Boa_Vista": "RR",
    "America/Araguaina": "TO",
  },
}

/** "US-TX" → "America/Chicago". */
export const REGION_TIME_ZONES: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(REGIONS).flatMap(([country, zones]) =>
    Object.entries(zones).flatMap(([timeZone, regions]) => regions.split(" ").map((region) => [`${country}-${region}`, timeZone])),
  ),
)
