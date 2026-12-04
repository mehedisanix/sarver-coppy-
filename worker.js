const TARGET_URL = "https://vat.gov.bd/sap/opu/odata/sap/ZOD_ERP_FMCA_MC_PUB_SRV/FormBundleRules";
const DEFAULT_ADMIN_PASSWORD = "5274100";
const KV_STATE_KEY = "nid_lookup_worker_state_v1";

const CREDITS = {
  Api_Owner: "@MehediSanix",
  Telegram: "@CobraX_Expire",
  Developer: "@XrootCodeX"
};

const FIELD_MAP = {
  A_DATE_BIRTH_RESI: "date_of_birth",
  A_NID_RESI: "nid",
  A_NAME_RESI: "name",
  A_MOBILE_RESI: "bank_mobile"
};

const MEMORY_STATE = {
  apiEnabled: true
};

function formatDob(dob) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dob);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dateObj = new Date(Date.UTC(year, month - 1, day));
  if (
    dateObj.getUTCFullYear() !== year ||
    dateObj.getUTCMonth() !== month - 1 ||
    dateObj.getUTCDate() !== day
  ) {
    return null;
  }
  return `${match[1]}${match[2]}${match[3]}`;
}

export default {
  async fetch(request, env, ctx) {
    const urlObj = new URL(request.url);
    const pathname = urlObj.pathname;

    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Accept, x-admin-password"
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    const jsonResponse = (data, status = 200) =>
      new Response(JSON.stringify(data, null, 2), {
        status,
        headers: {
          "Content-Type": "application/json; charset=UTF-8",
          "Cache-Control": "no-store",
          ...corsHeaders
        }
      });

    const htmlResponse = (html, status = 200) =>
      new Response(html, {
        status,
        headers: {
          "Content-Type": "text/html; charset=UTF-8",
          "Cache-Control": "no-store",
          ...corsHeaders
        }
      });

    const kv = env && env.API_KV ? env.API_KV : null;
    const adminPass = env && env.ADMIN_PASSWORD ? String(env.ADMIN_PASSWORD) : DEFAULT_ADMIN_PASSWORD;
    const state = await loadState(kv);

    // Admin Control UI
    if (pathname === "/admin" && request.method === "GET") {
      return htmlResponse(renderAdminHtml(state.apiEnabled, Boolean(kv)), 200);
    }

    // Admin API Endpoints
    if (pathname.startsWith("/admin/api/")) {
      const headerPass = request.headers.get("x-admin-password") || "";
      let bodyData = {};
      if (request.method === "POST") {
        try {
          bodyData = await request.json();
        } catch {
          bodyData = {};
        }
      }

      const authPass = headerPass || bodyData.password || "";
      if (!authPass || authPass !== adminPass) {
        return jsonResponse({
          status: "error",
          message: "ভুল অ্যাডমিন পাসওয়ার্ড।"
        }, 401);
      }

      if (pathname === "/admin/api/toggle" && request.method === "POST") {
        state.apiEnabled = typeof bodyData.enabled === "boolean" ? bodyData.enabled : !state.apiEnabled;
        await saveState(kv, state);
        return jsonResponse({
          status: "success",
          apiEnabled: state.apiEnabled,
          storage: kv ? "Cloudflare KV" : "Memory",
          ...CREDITS
        }, 200);
      }

      return jsonResponse({ status: "error", message: "Admin endpoint not found." }, 404);
    }

    // Permanent KV-backed API On/Off check
    if (!state.apiEnabled) {
      return jsonResponse({
        status: "disabled",
        message: "API সাময়িকভাবে বন্ধ রাখা হয়েছে। আপডেটের জন্য @CobraX_Empire চ্যানেলে যুক্ত থাকুন।",
        ...CREDITS
      }, 503);
    }

    // Extract nid & dob from GET query or POST body
    let nid = urlObj.searchParams.get("nid") || "";
    let dob = urlObj.searchParams.get("dob") || "";

    if ((!nid || !dob) && request.method === "POST") {
      const ct = (request.headers.get("content-type") || "").toLowerCase();
      try {
        if (ct.includes("application/json")) {
          const body = await request.json();
          nid = nid || (body?.nid ?? "");
          dob = dob || (body?.dob ?? "");
        } else if (ct.includes("application/x-www-form-urlencoded")) {
          const form = await request.formData();
          nid = nid || (form.get("nid") ?? "");
          dob = dob || (form.get("dob") ?? "");
        }
      } catch {}
    }

    nid = String(nid).trim();
    dob = String(dob).trim();

    if (!nid || !dob) {
      return jsonResponse({
        status: "error",
        message: "nid and dob parameters are required (dob format: YYYY-MM-DD)",
        ...CREDITS
      }, 400);
    }

    const dobFormatted = formatDob(dob);
    if (!dobFormatted) {
      return jsonResponse({
        status: "error",
        message: "Invalid dob format. Use YYYY-MM-DD",
        ...CREDITS
      }, 400);
    }

    const formDataArray = [
      {
        FormNo: 1,
        FormId: "U010",
        FieldIndex: "1",
        Data: [
          { FieldName: "A_01_STAKEHOLDER", FieldValue: 5 },
          { FieldName: "A_IDENT_CATE_RESI", FieldValue: "1" },
          { FieldName: "A_DATE_BIRTH_RESI", FieldValue: dobFormatted },
          { FieldName: "A_NID_RESI", FieldValue: nid },
          { FieldName: "A_NAME_RESI", FieldValue: "" },
          { FieldName: "A_MOBILE_RESI", FieldValue: "" },
          { FieldName: "A_EMAIL_RESI", FieldValue: "" }
        ]
      }
    ];

    const postData = {
      d: {
        FormBundleID: "",
        FormData: JSON.stringify(formDataArray),
        AccountID: "",
        RevenueType: "U010",
        FormBundleTypeID: "U010",
        FormProcess: "TAX_REGISTRATION",
        RuleID: "01"
      }
    };

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 30000);

      let upstreamRes;
      try {
        upstreamRes = await fetch(TARGET_URL, {
          method: "POST",
          signal: controller.signal,
          headers: {
            "User-Agent": "Mozilla/5.0",
            "Accept": "application/json",
            "Content-Type": "application/json",
            "X-REQUESTED-WITH": "XMLHttpRequest",
            "Origin": "https://vat.gov.bd",
            "Referer": "https://vat.gov.bd/sap/bc/ui5_ui5/sap/zmcf_pri/index.html"
          },
          body: JSON.stringify(postData)
        });
      } finally {
        clearTimeout(timeoutId);
      }

      const responseText = await upstreamRes.text();
      let data;
      try {
        data = JSON.parse(responseText);
      } catch {
        return jsonResponse({
          status: "error",
          message: "Invalid JSON response from upstream server",
          ...CREDITS
        }, 502);
      }

      if (!data?.d?.FormData) {
        return jsonResponse({
          status: "error",
          message: "FormData not found",
          ...CREDITS
        }, 404);
      }

      let formDataDecoded;
      try {
        formDataDecoded = JSON.parse(data.d.FormData);
      } catch {
        formDataDecoded = null;
      }

      if (!Array.isArray(formDataDecoded) || !Array.isArray(formDataDecoded[0]?.DATA)) {
        return jsonResponse({
          status: "error",
          message: "Failed to decode FormData",
          ...CREDITS
        }, 502);
      }

      const output = {
        status: "success",
        nid,
        date_of_birth: dob
      };

      for (const field of formDataDecoded[0].DATA) {
        const key = FIELD_MAP[field?.FIELDNAME || ""];
        if (key) {
          output[key] = field.FIELDVALUE ? String(field.FIELDVALUE) : "Not Found";
        }
      }

      for (const mapped of Object.values(FIELD_MAP)) {
        if (!(mapped in output)) {
          output[mapped] = "Not Found";
        }
      }

      Object.assign(output, CREDITS);

      return jsonResponse(output, 200);
    } catch (err) {
      return jsonResponse({
        status: "error",
        message: err && err.message ? err.message : String(err),
        ...CREDITS
      }, 502);
    }
  }
};

async function loadState(kv) {
  if (kv) {
    try {
      const saved = await kv.get(KV_STATE_KEY, { type: "json" });
      if (saved && typeof saved === "object" && typeof saved.apiEnabled === "boolean") {
        return { apiEnabled: saved.apiEnabled };
      }
    } catch {}
  }
  return { ...MEMORY_STATE };
}

async function saveState(kv, state) {
  MEMORY_STATE.apiEnabled = Boolean(state.apiEnabled);
  if (kv) {
    try {
      await kv.put(KV_STATE_KEY, JSON.stringify(MEMORY_STATE));
    } catch {}
  }
}

function renderAdminHtml(enabled, hasKv) {
  return `<!DOCTYPE html>
<html lang="bn">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Admin • ${CREDITS.Telegram}</title>
  <style>
    body { font-family: sans-serif; background: #0b0f17; color: #f1f5f9; padding: 24px; }
    .box { max-width: 420px; margin: 0 auto; background: #131b2b; padding: 20px; border-radius: 14px; border: 1px solid #24324d; }
    input, button { width: 100%; padding: 11px; margin-top: 10px; border-radius: 8px; border: none; font-size: 14px; }
    input { background: #0b0f17; color: #fff; border: 1px solid #334155; }
    button { background: #22c55e; color: #052e16; font-weight: 700; cursor: pointer; }
    .off { background: #ef4444; color: #fff; }
    .meta { font-size: 12px; color: #94a3b8; margin-top: 12px; }
  </style>
</head>
<body>
  <div class="box">
    <h3>API Control (${CREDITS.Telegram})</h3>
    <p class="meta">Owner: ${CREDITS.Api_Owner} | Dev: ${CREDITS.Developer} | Storage: ${hasKv ? "Cloudflare KV" : "Memory"}</p>
    <p>Status: <strong id="st">${enabled ? "ONLINE" : "OFFLINE"}</strong></p>
    <input type="password" id="pw" placeholder="Admin Password" />
    <button id="btn" class="${enabled ? "off" : ""}" onclick="toggle()">${enabled ? "Turn OFF API" : "Turn ON API"}</button>
    <div id="msg" class="meta"></div>
  </div>
  <script>
    async function toggle() {
      const password = document.getElementById("pw").value.trim();
      const res = await fetch("/admin/api/toggle", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-admin-password": password },
        body: JSON.stringify({ password })
      });
      const data = await res.json();
      if (!res.ok) return alert(data.message || "Failed");
      const on = Boolean(data.apiEnabled);
      document.getElementById("st").textContent = on ? "ONLINE" : "OFFLINE";
      const btn = document.getElementById("btn");
      btn.textContent = on ? "Turn OFF API" : "Turn ON API";
      btn.className = on ? "off" : "";
      document.getElementById("msg").textContent = "Saved to " + data.storage;
    }
  </script>
</body>
</html>`;
}
