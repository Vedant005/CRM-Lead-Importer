import groq from "../config/groq.config.js";

const ALLOWED_CRM_STATUS = [
  "GOOD_LEAD_FOLLOW_UP",
  "DID_NOT_CONNECT",
  "BAD_LEAD",
  "SALE_DONE",
];

const ALLOWED_DATA_SOURCES = [
  "leads_on_demand",
  "meridian_tower",
  "eden_park",
  "varah_swamy",
  "sarjapur_plots",
];

export interface SanitizedItem {
  skip: boolean;
  skip_reason: string;
  record: Record<string, string>;
}

const SYSTEM_PROMPT = `
You are an expert AI CSV Lead Extractor & Schema Normalizer for DataWeave CRM.
Analyze arbitrary CSV rows and extract each lead into DataWeave CRM format.
Return ONLY a valid JSON object:
{
  "records": [
    {
      "skip": false,
      "skip_reason": "",
      "record": {
        "created_at": "2026-05-13 14:20:48",
        "name": "John Doe",
        "email": "john.doe@example.com",
        "country_code": "+91",
        "mobile_without_country_code": "9876543210",
        "company": "DataWeave",
        "city": "Mumbai",
        "state": "Maharashtra",
        "country": "India",
        "lead_owner": "test@gmail.com",
        "crm_status": "GOOD_LEAD_FOLLOW_UP",
        "crm_note": "Client is asking to reschedule demo",
        "data_source": "",
        "possession_time": "",
        "description": ""
      }
    }
  ]
}`;

export const sanitizeRecord = (
  item: { skip?: boolean; skip_reason?: string; record?: Record<string, unknown> } | Record<string, unknown> | undefined,
  originalRow: Record<string, unknown> = {}
): SanitizedItem => {
  if (!item || typeof item !== "object") {
    return {
      skip: true,
      skip_reason: "Invalid record format from AI",
      record: Object.fromEntries(Object.entries(originalRow).map(([k, v]) => [k, String(v ?? "")])),
    };
  }

  const wrapped = item as { skip?: boolean; skip_reason?: string; record?: Record<string, unknown> };
  const rec = (wrapped.record || item) as Record<string, unknown>;
  let skip = Boolean(wrapped.skip);
  let skip_reason = wrapped.skip_reason || "";

  let email = (rec.email || "").toString().trim();
  if (["n/a", "null", "undefined"].includes(email.toLowerCase())) email = "";

  const mobile = (rec.mobile_without_country_code || "").toString().replace(/[^0-9]/g, "");
  let countryCode = (rec.country_code || "").toString().trim();
  if (countryCode && !countryCode.startsWith("+") && countryCode.length <= 4) {
    countryCode = `+${countryCode}`;
  }

  if (!email && !mobile) {
    skip = true;
    if (!skip_reason) skip_reason = "Missing both email and mobile number";
  }

  let crm_status = (rec.crm_status || "").toString().trim();
  if (!ALLOWED_CRM_STATUS.includes(crm_status)) {
    const upper = crm_status.toUpperCase();
    if (upper.includes("SALE") || upper.includes("WON") || upper.includes("CLOSED")) crm_status = "SALE_DONE";
    else if (upper.includes("BAD") || upper.includes("LOST") || upper.includes("JUNK") || upper.includes("NOT_INTERESTED")) crm_status = "BAD_LEAD";
    else if (upper.includes("CONNECT") || upper.includes("RING") || upper.includes("BUSY") || upper.includes("UNREACHABLE")) crm_status = "DID_NOT_CONNECT";
    else crm_status = "GOOD_LEAD_FOLLOW_UP";
  }

  let data_source = (rec.data_source || "").toString().toLowerCase().trim().replace(/[-\s]/g, "_");
  if (!ALLOWED_DATA_SOURCES.includes(data_source)) data_source = "";

  let created_at = (rec.created_at || "").toString();
  if (!created_at || isNaN(new Date(created_at).getTime())) {
    created_at = new Date().toISOString().replace("T", " ").substring(0, 19);
  }

  return {
    skip,
    skip_reason,
    record: {
      created_at,
      name: (rec.name || "").toString().trim(),
      email,
      country_code: countryCode,
      mobile_without_country_code: mobile,
      company: (rec.company || "").toString().trim(),
      city: (rec.city || "").toString().trim(),
      state: (rec.state || "").toString().trim(),
      country: (rec.country || "").toString().trim(),
      lead_owner: (rec.lead_owner || "").toString().trim(),
      crm_status,
      crm_note: (rec.crm_note || "").toString().trim(),
      data_source,
      possession_time: (rec.possession_time || "").toString().trim(),
      description: (rec.description || "").toString().trim(),
    },
  };
};

export const processBatch = async (
  headers: string[],
  rows: Record<string, unknown>[]
): Promise<{ records: SanitizedItem[] }> => {
  const model = process.env.GROQ_MODEL || "openai/gpt-oss-120b";
  const completion = await groq.chat.completions.create({
    model,
    temperature: 0.1,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: JSON.stringify({ headers, rows }) },
    ],
  });

  const parsed = JSON.parse(completion.choices[0].message.content || "{}") as {
    records?: Array<Record<string, unknown>>;
    data?: Array<Record<string, unknown>>;
    leads?: Array<Record<string, unknown>>;
  };
  const rawRecords = parsed.records || parsed.data || parsed.leads || [];
  return {
    records: rows.map((originalRow, index) => sanitizeRecord(rawRecords[index], originalRow)),
  };
};
