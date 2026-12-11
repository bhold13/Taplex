"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import QRCode from "qrcode";
import NfcSecure424Row, {type Secure424Metadata} from "@/components/admin/nfc-secure424-row";
import { zipSync } from "fflate";
import { readApiResponse } from "@/lib/client-response";

type Unit = {
  secure424?: Secure424Metadata|null;
  id: string;
  securityMode?: string;
  securityStatus?: string;
  serialNumber: string;
  status: string;
  batchNumber: string;
  productType: string;
  color: string;
  sku: string;
  ownerEmail: string | null;
  ownerName: string | null;
  profileHandle: string | null;
  orderId: string | null;
  purchaserEmail: string | null;
  tapCount: number;
  lastTappedAt: string | null;
  updatedAt: string;
  permanentUrl: string | null;
  resolverRecoverable: boolean;
  claimProtected: boolean;
  programmingStatus: string;
  writableStatus: string;
  verifiedAt: string | null;
};
type CreatedUnit = {
  securityMode?: string;
  id: string;
  serialNumber: string;
  url: string;
  claimCode: string;
  qrFilename: string;
};
type AuditLog = {
  id: string;
  serial_number?: string;
  batch_number?: string;
  actor_email: string;
  action: string;
  metadata_json: string;
  created_at: string;
};
type Toast = { kind: "success" | "error"; message: string };

const emptyBatch = {
  productType: "NFC Tag",
  formFactor: "tag",
  chipType: "NTAG213",
  color: "Black & Gold",
  sku: "TLX-TAG",
  batchNumber: "",
  quantity: "10",
  status: "unclaimed",
  purchaserEmail: "",
  orderId: "",
  supplier: "",
  purchaseDate: "",
  notes: "",
  batchStatus: "active",
  securityMode: "STANDARD",
  batchPurpose: "profile",
  linkedExperienceId: "",
  destinationUrl: "",
  destinationName: "",
};

export default function NfcInventoryManager({
  experienceId = "",
  eventCode = "",
  onCreated,
}: { experienceId?: string; eventCode?: string; onCreated?: () => void } = {}) {
  const [availableExperiences,setAvailableExperiences]=useState<Array<{id:string;title:string}>>([]);
  useEffect(()=>{fetch("/api/admin/experiences").then(async r=>await r.json() as {experiences?:Array<{id:string;title:string}>;projects?:Array<{id:string;title:string}>}).then(d=>setAvailableExperiences(d.experiences||d.projects||[])).catch(()=>{});},[]);
  const [units, setUnits] = useState<Unit[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [created, setCreated] = useState<CreatedUnit[]>([]);
  const [form, setForm] = useState({
    ...emptyBatch,
    ...(experienceId
      ? {
          status: "active",
          batchPurpose: "experience",
          batchNumber:
            (eventCode || "EXP") + "-" + Date.now().toString(36).toUpperCase(),
        }
      : {}),
  });
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [productType, setProductType] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [showAudit, setShowAudit] = useState(false);
  const [resetUnit, setResetUnit] = useState<Unit | null>(null);
  const [resetReason, setResetReason] = useState("");
  const [confirmFrozenReset, setConfirmFrozenReset] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const query = new URLSearchParams();
      if (experienceId) query.set("experienceId", experienceId);
      if (search.trim()) query.set("search", search.trim());
      if (status) query.set("status", status);
      if (productType) query.set("productType", productType);
      const response = await fetch(`/api/admin/nfc?${query}`, {
        headers: { Accept: "application/json" },
      });
      const data = await readApiResponse<{
        units?: Unit[];
        auditLogs?: AuditLog[];
      }>(response);
      if (!response.ok)
        throw new Error(data.error || "NFC inventory could not be loaded.");
      setUnits(data.units || []);
      setAuditLogs(data.auditLogs || []);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "NFC inventory could not be loaded.",
      );
    } finally {
      setLoading(false);
    }
  }, [productType, search, status, experienceId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 250);
    return () => window.clearTimeout(timer);
  }, [load]);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  function openReset(unit: Unit) {
    setResetUnit(unit);
    setResetReason("");
    setConfirmFrozenReset(false);
    setToast(null);
  }

  async function confirmReset() {
    if (!resetUnit || (resetUnit.status === "frozen" && !confirmFrozenReset))
      return;
    setBusy(true);
    setError("");
    setMessage("");
    setToast(null);
    try {
      const response = await fetch("/api/admin/nfc", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "reset",
          unitId: resetUnit.id,
          reason: resetReason,
          confirmFrozen: confirmFrozenReset,
        }),
      });
      const data = await readApiResponse<{ claimCode?: string }>(response);
      if (!response.ok) throw new Error(data.error || "Tag reset failed.");
      setResetUnit(null);
      setResetReason("");
      setConfirmFrozenReset(false);
      setToast({
        kind: "success",
        message: `Tag reset. New one-time activation code: ${data.claimCode || "issue one before delivery"}. Save it now.`,
      });
      await load();
    } catch (caught) {
      setToast({
        kind: "error",
        message:
          caught instanceof Error
            ? caught.message
            : "Tag reset failed. Please try again.",
      });
    } finally {
      setBusy(false);
    }
  }

  async function createBatch(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    setCreated([]);
    try {
      const response = await fetch("/api/admin/nfc", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...form,
          experienceId: experienceId || form.linkedExperienceId,
          eventCode,
          quantity: Number(form.quantity),
        }),
      });
      const data = await readApiResponse<{ units?: CreatedUnit[] }>(response);
      if (!response.ok || !data.units)
        throw new Error(data.error || "Batch could not be created.");
      setCreated(data.units);
      setMessage(
        (experienceId || form.linkedExperienceId)
          ? `${data.units.length} active Experience tags created. They already belong to the experience owner and do not need to be claimed.`
          : form.destinationUrl?`${data.units.length} website tags created. Change their URL later from each tag’s Destination tab.`:form.batchPurpose!=="profile"?`${data.units.length} unassigned inventory units created. No experience or claim page was created.`:`${data.units.length} profile resolver links created. Download their manifest and QR codes.`,
      );
      setForm({...form,batchNumber:""});
      onCreated?.();
      await load();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Batch could not be created.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function action(unit: Unit, kind: string) {
    let recipientEmail = "";
    let orderId = "";
    if (kind === "transfer") {
      recipientEmail =
        window
          .prompt("Recipient email (they must authenticate and accept):", "")
          ?.trim() || "";
      if (!recipientEmail) return;
    }
    if (kind === "assign") {
      recipientEmail =
        window
          .prompt(
            "Purchaser email for this protected assignment:",
            unit.purchaserEmail || "",
          )
          ?.trim() || "";
      if (!recipientEmail) return;
      orderId =
        window.prompt("Order ID (optional):", unit.orderId || "")?.trim() || "";
    }
    if (
      (kind === "freeze" || kind === "replace") &&
      !window.confirm(
        kind === "freeze"
          ? `Freeze ${unit.serialNumber}? Future taps will stop.`
          : `Replace ${unit.serialNumber}? The old URL will be frozen and a new one-time secret generated.`,
      )
    )
      return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/admin/nfc", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: kind,
          unitId: unit.id,
          experienceId,
          recipientEmail,
          purchaserEmail: recipientEmail,
          orderId,
        }),
      });
      const data = await readApiResponse<{
        message?: string;
        replacement?: CreatedUnit;
        claimCode?: string;
        resolver?: { url: string; qrFilename: string };
      }>(response);
      if (!response.ok)
        throw new Error(data.error || "Inventory action failed.");
      if (data.replacement) {
        setCreated([data.replacement]);
        setMessage(
          "Replacement created. Download its QR and custody CSV now; the original is frozen.",
        );
      } else if (data.resolver) {
        setCreated([
          {
            id: unit.id,
            serialNumber: unit.serialNumber,
            url: data.resolver.url,
            claimCode: "UNCHANGED",
            qrFilename: data.resolver.qrFilename,
          },
        ]);
        setMessage(
          "Authorized resolver security reset complete. Reprogram and reverify the physical tag before activation.",
        );
      } else if (data.claimCode)
        setMessage(
          `New one-time activation code for ${unit.serialNumber}: ${data.claimCode}. Save it now; TapLex stores only its hash.`,
        );
      else setMessage(data.message || `${unit.serialNumber} updated.`);
      await load();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Inventory action failed.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function setUnitStatus(
    unit: Unit,
    nextStatus: "inventory" | "unclaimed" | "draft" | "disabled" | "retired",
  ) {
    const confirmRetire = nextStatus === "retired";
    if (confirmRetire) {
      const confirmation = window.prompt(
        `Retirement is permanent. Type RETIRE to retire ${unit.serialNumber}:`,
        "",
      );
      if (confirmation !== "RETIRE") return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/admin/nfc", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "set_status",
          unitId: unit.id,
          status: nextStatus,
          confirmRetire,
        }),
      });
      const data = await readApiResponse<{ claimCode?: string }>(response);
      if (!response.ok)
        throw new Error(data.error || "Status could not be changed.");
      setMessage(
        data.claimCode
          ? `${unit.serialNumber} is now ${nextStatus}. One-time activation code: ${data.claimCode}. Save it now.`
          : `${unit.serialNumber} is now ${nextStatus}.`,
      );
      await load();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Status could not be changed.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function markProgramming(
    unit: Unit,
    programmingStatus: "programmed" | "verified" | "installed" | "locked",
  ) {
    const readbackUrl =
      programmingStatus === "verified"
        ? window
            .prompt(
              "Paste the HTTPS URL read back from the physical NFC tag:",
              unit.permanentUrl || "",
            )
            ?.trim()
        : undefined;
    if (programmingStatus === "verified" && !readbackUrl) return;
    const confirmLock =
      programmingStatus === "locked"
        ? window.confirm(
            "Permanently lock this NFC chip only after readback and QR verification. Continue?",
          )
        : false;
    if (programmingStatus === "locked" && !confirmLock) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/admin/nfc", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "mark_programming",
          unitId: unit.id,
          programmingStatus,
          readbackUrl,
          confirmLock,
        }),
      });
      const data = await readApiResponse<Record<string, never>>(response);
      if (!response.ok)
        throw new Error(
          data.error || "Programming status could not be updated.",
        );
      setMessage(`${unit.serialNumber} marked ${programmingStatus}.`);
      await load();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Programming status could not be updated.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function rotateResolver(unit: Unit) {
    const reason = window
      .prompt(
        "Security-reset reason. This changes the permanent resolver and requires reprogramming:",
        "",
      )
      ?.trim();
    if (
      !reason ||
      !window.confirm(
        `Change the resolver for ${unit.serialNumber}? The old NFC/QR URL will stop working.`,
      )
    )
      return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/admin/nfc", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "rotate_resolver",
          unitId: unit.id,
          reason,
          confirmSecurityReset: true,
        }),
      });
      const data = await readApiResponse<{
        resolver?: { url: string; qrFilename: string };
      }>(response);
      if (!response.ok || !data.resolver)
        throw new Error(data.error || "Resolver security reset failed.");
      setCreated([
        {
          id: unit.id,
          serialNumber: unit.serialNumber,
          url: data.resolver.url,
          claimCode: "UNCHANGED",
          qrFilename: data.resolver.qrFilename,
        },
      ]);
      setMessage(
        "New resolver created. Reprogram the physical tag and replace its QR before reactivation.",
      );
      await load();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Resolver security reset failed.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function downloadExistingQr(unit: Unit) {
    if (!unit.permanentUrl) return;
    await downloadQr({
      id: unit.id,
      serialNumber: unit.serialNumber,
      url: unit.permanentUrl,
      claimCode: "",
      qrFilename: `${unit.serialNumber.replace(/[^A-Za-z0-9._-]/g, "_")}.png`,
    });
  }

  function downloadCsv() {
    const rows = [
      [
        "serial_number",
        "permanent_https_url",
        "activation_method",
        "qr_filename",
      ],
      ...created.map((unit) => [
        unit.serialNumber,
        unit.url,
        "No activation code required",
        unit.qrFilename,
      ]),
    ];
    downloadBlob(
      new Blob([rows.map((row) => row.map(csvCell).join(",")).join("\r\n")], {
        type: "text/csv;charset=utf-8",
      }),
      `taplex-nfc-${Date.now()}.csv`,
    );
  }

  async function downloadQr(unit: CreatedUnit) {
    const dataUrl = await QRCode.toDataURL(unit.url, {
      width: 1200,
      margin: 4,
      errorCorrectionLevel: "H",
      color: { dark: "#090909", light: "#ffffff" },
    });
    const link = document.createElement("a");
    link.href = dataUrl;
    link.download = unit.qrFilename;
    link.click();
  }

  async function downloadAllQrs() {
    setBusy(true);
    setError("");
    try {
      const files: Record<string, Uint8Array> = {};
      for (const [index, unit] of created.entries()) {
        setMessage(`Generating QR ${index + 1} of ${created.length}…`);
        const dataUrl = await QRCode.toDataURL(unit.url, {
          width: 720,
          margin: 4,
          errorCorrectionLevel: "H",
          color: { dark: "#090909", light: "#ffffff" },
        });
        const binary = atob(dataUrl.split(",")[1] || "");
        files[unit.qrFilename] = Uint8Array.from(binary, (character) =>
          character.charCodeAt(0),
        );
      }
      const archive = zipSync(files, { level: 0 });
      const buffer = archive.buffer.slice(
        archive.byteOffset,
        archive.byteOffset + archive.byteLength,
      ) as ArrayBuffer;
      downloadBlob(
        new Blob([buffer], { type: "application/zip" }),
        `taplex-qr-${Date.now()}.zip`,
      );
      setMessage(
        `${created.length} matching QR files downloaded as a ZIP. Keep it with the CSV production manifest.`,
      );
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "QR ZIP could not be generated.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <section className="nfc-admin">
        <div className="nfc-admin-intro">
          <div>
            <span>NFC PRODUCT CONTROL</span>
            <h2>
              {experienceId
                ? "Create & manage this experience’s NFC batch"
                : "NFC inventory & batches"}
            </h2>
            <p>
              {experienceId
                ? `Experience tags are activated for this experience’s owner immediately${eventCode ? " and can also connect to event " + eventCode : ""}. Nobody claims them. Their permanent resolver can be changed here without rewriting the physical tag.`
                : "Create profile products, connect an existing experience, send people to a company website, or prepare unassigned inventory. Destinations stay editable."}
            </p>
          </div>
          <div className="nfc-status-summary">
            <b>{units.length}</b>
            <span>visible results</span>
            <small>
              {units.filter((unit) => unit.status === "active").length} active ·{" "}
              {units.reduce((sum, unit) => sum + unit.tapCount, 0)} private taps
            </small>
          </div>
        </div>
        {error ? (
          <div className="admin-alert error" role="alert">
            {error}
          </div>
        ) : null}
        {message ? (
          <div className="admin-alert success" role="status">
            {message}
          </div>
        ) : null}
        <div className="nfc-admin-grid">
          <form className="nfc-batch-form" onSubmit={createBatch}>
            <div className="manager-heading">
              <span>Production batch</span>
              <b>Create permanent links</b>
            </div>
            <div className="nfc-form-grid">
              <label>
                Batch purpose
                <select value={form.batchPurpose} onChange={event=>setForm({...form,batchPurpose:event.target.value,linkedExperienceId:"",destinationUrl:""})} disabled={Boolean(experienceId)}>
                  <option value="profile">Profile</option><option value="experience">Experience</option><option value="music">Music</option><option value="event">Event</option><option value="membership">Membership</option><option value="product">Product</option><option value="custom">Company website / URL or unassigned</option>
                </select>
              </label>
              {!experienceId && form.batchPurpose!=="profile"?<label>Existing experience (optional)<select value={form.linkedExperienceId} onChange={e=>setForm({...form,linkedExperienceId:e.target.value,destinationUrl:""})}><option value="">No experience · prepare inventory first</option>{availableExperiences.map(e=><option key={e.id} value={e.id}>{e.title}</option>)}</select></label>:null}
              {!experienceId&&form.batchPurpose==="custom"&&!form.linkedExperienceId?<><label>Company / destination name (optional)<input value={form.destinationName} onChange={e=>setForm({...form,destinationName:e.target.value})} placeholder="Company name" maxLength={100}/></label><label>Company website URL (optional)<input type="url" value={form.destinationUrl} onChange={e=>setForm({...form,destinationUrl:e.target.value})} placeholder="https://company.com"/><small>Add a URL to activate these tags for your account. Leave blank to create unassigned inventory. No experience is required.</small></label></>:null}
              <label>Chip security<select value={form.securityMode} onChange={e=>setForm({...form,securityMode:e.target.value,chipType:e.target.value==="NTAG424DNA"?"NTAG 424 DNA":"NTAG213"})}><option value="STANDARD">Standard NFC</option><option value="NTAG424DNA">TapLex Secure</option></select>{form.securityMode==="NTAG424DNA"?<small>NTAG 424 DNA · TapLex Secure Default · SDM provisioning required</small>:null}</label>
              <label>
                Product type
                <select
                  value={form.productType}
                  onChange={(event) =>
                    setForm({ ...form, productType: event.target.value })
                  }
                >
                  <option>NFC Tag</option>
                  <option>NFC Card</option>
                  <option>NFC Wristband</option>
                  <option>NFC Keychain</option>
                  <option>NFC Sticker</option>
                  <option>Clothing NFC Tag</option>
                  <option>Custom NFC Product</option>
                </select>
              </label>
              <details open={!experienceId} className="nfc-batch-details"><summary>Inventory details (optional, defaults ready)</summary><div className="nfc-form-grid">
              <label>
                Form factor
                <input
                  value={form.formFactor}
                  onChange={(event) =>
                    setForm({ ...form, formFactor: event.target.value })
                  }
                  maxLength={40}
                  required
                />
              </label>
              <label>
                Chip type
                <input
                  value={form.chipType}
                  onChange={(event) =>
                    setForm({ ...form, chipType: event.target.value })
                  }
                  maxLength={40}
                  required
                />
              </label>
              <label>
                Color
                <input
                  value={form.color}
                  onChange={(event) =>
                    setForm({ ...form, color: event.target.value })
                  }
                  maxLength={40}
                  required
                />
              </label>
              <label>
                SKU
                <input
                  value={form.sku}
                  onChange={(event) =>
                    setForm({ ...form, sku: event.target.value.toUpperCase() })
                  }
                  maxLength={24}
                  required
                  placeholder="TLX-TAG"
                />
              </label>
              <label>
                Batch number
                <input
                  value={form.batchNumber}
                  onChange={(event) =>
                    setForm({
                      ...form,
                      batchNumber: event.target.value.toUpperCase(),
                    })
                  }
                  maxLength={32}
                  required
                  placeholder="2026-001"
                />
              </label>
              <label>
                Supplier
                <input
                  value={form.supplier}
                  onChange={(event) =>
                    setForm({ ...form, supplier: event.target.value })
                  }
                  maxLength={100}
                />
              </label>
              <label>
                Purchase date
                <input
                  type="date"
                  value={form.purchaseDate}
                  onChange={(event) =>
                    setForm({ ...form, purchaseDate: event.target.value })
                  }
                />
              </label>
              </div></details>
              <label>
                Quantity
                <input
                  type="number"
                  min="1"
                  max="500"
                  value={form.quantity}
                  onChange={(event) =>
                    setForm({ ...form, quantity: event.target.value })
                  }
                  required
                />
              </label>
              {experienceId || form.linkedExperienceId || form.destinationUrl || form.batchPurpose!=="profile" ? (
                <label>
                  Initial state
                  <select value="active" disabled>
                    <option value="active">
                      {experienceId||form.linkedExperienceId?"Active · assigned to experience owner":form.destinationUrl?"Active · assigned to your account":"Inventory · configure destination later"}
                    </option>
                  </select>
                </label>
              ) : (
                <>
                  <label>
                    Initial state
                    <select
                      value={form.status}
                      onChange={(event) =>
                        setForm({ ...form, status: event.target.value })
                      }
                    >
                      <option value="inventory">Inventory (not claimable)</option>
                      <option value="unclaimed">Unclaimed (code required)</option>
                      <option value="draft">Draft setup</option>
                    </select>
                  </label>
                  <label>
                    Purchaser email <small>Optional reservation</small>
                    <input
                      type="email"
                      value={form.purchaserEmail}
                      onChange={(event) =>
                        setForm({ ...form, purchaserEmail: event.target.value })
                      }
                      placeholder="buyer@example.com"
                    />
                  </label>
                  <label>
                    Order ID <small>Optional</small>
                    <input
                      value={form.orderId}
                      onChange={(event) =>
                        setForm({ ...form, orderId: event.target.value })
                      }
                      maxLength={80}
                    />
                  </label>
                </>
              )}
              <label>
                Notes
                <input
                  value={form.notes}
                  onChange={(event) =>
                    setForm({ ...form, notes: event.target.value })
                  }
                  maxLength={500}
                />
              </label>
            </div>
            <button
              className="button button-gold"
              type="submit"
              disabled={busy}
            >
              {busy
                ? "Generating securely…"
                : experienceId
                  ? "Generate active Experience tag batch"
                  : form.destinationUrl?"Create website tag batch":form.batchPurpose!=="profile"?"Create unassigned inventory":"Generate profile claim batch"}
            </button>
            <p className="nfc-security-note">
              {experienceId
                ? "Each tag opens this experience immediately. Its permanent resolver stays the same when you edit the experience or change its destination."
                : form.destinationUrl?"These tags open your website. Change the URL later in Security & tag details → Destination without rewriting the chip.":form.batchPurpose!=="profile"?"No experience or claim page is created. Units stay in inventory until you assign and configure them.":"Customers tap, sign in or create an account, then activate their profile. No activation code required."}
            </p>
          </form>
          <aside className="nfc-custody">
            <div className="manager-heading">
              <span>Production custody export</span>
              <b>
                {created.length
                  ? `${created.length} products ready`
                  : "Waiting for a batch"}
              </b>
            </div>
            {created.length ? (
              <>
                <div className="nfc-custody-warning">
                  <b>
                    {experienceId
                      ? "No claim step required"
                      : "No activation code required"}
                  </b>
                  <p>
                    {experienceId
                      ? "Program these permanent URLs into the physical tags. They are already assigned to this experience’s owner."
                      : "Program the permanent URLs into your tags. Profile customers tap and sign in to activate. Website tags open their assigned destination; inventory waits for assignment."}
                  </p>
                </div>
                <div className="nfc-download-actions">
                  <button type="button" onClick={downloadCsv}>
                    Download programming CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => void downloadAllQrs()}
                    disabled={busy}
                  >
                    Download all QR (.zip)
                  </button>
                </div>
                <div className="nfc-secret-list">
                  {created.map((unit) => (
                    <article key={unit.id}>
                      <div>
                        <b>{unit.serialNumber}</b>
                    <a href={`/admin/nfc/security/${unit.id}`}>Security &amp; tag details · {unit.securityMode||"STANDARD"}</a>
                        <small>
                          {"NO ACTIVATION CODE REQUIRED"} ·{" "}
                          {unit.qrFilename}
                        </small>
                      </div>
                      <a
                        href={`${unit.url}?preview=1`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Safe test
                      </a>
                      <button
                        type="button"
                        onClick={() => void downloadQr(unit)}
                      >
                        QR ↓
                      </button>
                    </article>
                  ))}
                </div>
              </>
            ) : (
              <p className="admin-empty">
                Create a batch, replacement, or authorized resolver reset.
              </p>
            )}
          </aside>
        </div>
        <div className="nfc-inventory-toolbar">
          <label>
            <span>Search inventory</span>
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Serial, owner, batch, UID, product, token…"
            />
          </label>
          <label>
            <span>Status</span>
            <select
              value={status}
              onChange={(event) => setStatus(event.target.value)}
            >
              <option value="">All statuses</option>
              <option>inventory</option>
              <option>unclaimed</option>
              <option>draft</option>
              <option>active</option>
              <option>frozen</option>
              <option>disabled</option>
              <option>transfer_pending</option>
              <option>retired</option>
            </select>
          </label>
          <label>
            <span>Product type</span>
            <select
              value={productType}
              onChange={(event) => setProductType(event.target.value)}
            >
              <option value="">All products</option>
              <option>NFC Tag</option>
              <option>NFC Card</option>
              <option>NFC Wristband</option>
              <option>NFC Keychain</option>
              <option>NFC Sticker</option>
              <option>Clothing NFC Tag</option>
              <option>Custom NFC Product</option>
            </select>
          </label>
          <button type="button" onClick={() => setShowAudit(!showAudit)}>
            {showAudit ? "Hide audit log" : "View audit log"}
          </button>
        </div>
        {showAudit ? (
          <div className="nfc-audit">
            <div className="manager-heading">
              <span>Immutable operations trail</span>
              <b>Latest 100 events</b>
            </div>
            {auditLogs.map((log) => (
              <article key={log.id}>
                <span>{log.action}</span>
                <b>{log.serial_number || log.batch_number || "Inventory"}</b>
                <small>
                  {log.actor_email} ·{" "}
                  {new Date(log.created_at).toLocaleString()}
                </small>
              </article>
            ))}
          </div>
        ) : null}
        <div className="nfc-table-wrap">
          <table className="nfc-table">
            <thead>
              <tr>
                <th>Product</th>
                <th>Status</th>
                <th>Owner / order</th>
                <th>Programming</th>
                <th>Taps</th>
                <th>Controls</th>
              </tr>
            </thead>
            <tbody>
              {units.map((unit) => (
                <tr key={unit.id}>
                  <td>
                    <b>{unit.serialNumber}</b>
                    <a href={`/admin/nfc/security/${unit.id}`}>Security &amp; tag details · {unit.securityMode||"STANDARD"}</a>
                    <NfcSecure424Row unitId={unit.id} serialNumber={unit.serialNumber} metadata={unit.secure424} securityMode={unit.securityMode} onChanged={load}/>
                    <small>
                      {unit.color} {unit.productType} · {unit.sku}
                    </small>
                    {unit.permanentUrl ? (
                      <code>{unit.permanentUrl}</code>
                    ) : (
                      <small>Legacy resolver not recoverable</small>
                    )}
                  </td>
                  <td>
                    <span className={`nfc-pill ${unit.status}`}>
                      {unit.status}
                    </span>
                    {unit.status === "inventory" ? (
                      <button
                        className="nfc-inline-action"
                        onClick={() => void setUnitStatus(unit, "unclaimed")}
                        disabled={busy}
                      >
                        Release for claim
                      </button>
                    ) : unit.status === "unclaimed" ? (
                      <button
                        className="nfc-inline-action"
                        onClick={() => void setUnitStatus(unit, "inventory")}
                        disabled={busy}
                      >
                        Return to inventory
                      </button>
                    ) : null}
                    <small>
                      {experienceId && unit.status === "active"
                        ? "Experience-owned · no claim required"
                        : unit.claimProtected
                        ? "Protected claim code"
                        : "Claim code required"}
                    </small>
                  </td>
                  <td>
                    <b>
                      {unit.ownerEmail || unit.purchaserEmail || "Not assigned"}
                    </b>
                    <small>
                      {unit.profileHandle
                        ? `@${unit.profileHandle}`
                        : unit.orderId || unit.batchNumber}
                    </small>
                  </td>
                  <td>
                    <b>{unit.programmingStatus}</b>
                    <small>
                      {unit.writableStatus}
                      {unit.verifiedAt ? " · verified" : ""}
                    </small>
                  </td>
                  <td>
                    <b>{unit.tapCount}</b>
                    <small>
                      {unit.lastTappedAt
                        ? new Date(unit.lastTappedAt).toLocaleDateString()
                        : "No taps"}
                    </small>
                  </td>
                  <td>
                    <div className="nfc-row-actions">
                      {experienceId &&
                      !unit.ownerEmail &&
                      unit.status !== "retired" ? (
                        <button
                          onClick={() =>
                            void action(unit, "attach_experience")
                          }
                          disabled={busy}
                        >
                          Activate as Experience tag
                        </button>
                      ) : null}
                      {unit.permanentUrl ? (
                        <button
                          onClick={() => void downloadExistingQr(unit)}
                          disabled={busy}
                        >
                          QR
                        </button>
                      ) : null}
                      {!unit.ownerEmail ? (
                        <button
                          onClick={() => void action(unit, "assign")}
                          disabled={busy}
                        >
                          Assign
                        </button>
                      ) : null}
                      {!unit.ownerEmail ? (
                        <button
                          onClick={() => void action(unit, "issue_claim_code")}
                          disabled={busy}
                        >
                          Issue code
                        </button>
                      ) : null}
                      {unit.programmingStatus === "unprogrammed" ? (
                        <button
                          onClick={() =>
                            void markProgramming(unit, "programmed")
                          }
                          disabled={busy}
                        >
                          Programmed
                        </button>
                      ) : unit.programmingStatus === "programmed" ? (
                        <button
                          onClick={() => void markProgramming(unit, "verified")}
                          disabled={busy}
                        >
                          Verify readback
                        </button>
                      ) : unit.programmingStatus === "verified" ? (
                        <button
                          onClick={() =>
                            void markProgramming(unit, "installed")
                          }
                          disabled={busy}
                        >
                          Installed
                        </button>
                      ) : null}
                      {unit.writableStatus !== "locked" && unit.verifiedAt ? (
                        <button
                          onClick={() => void markProgramming(unit, "locked")}
                          disabled={busy}
                        >
                          Lock chip
                        </button>
                      ) : null}
                      {unit.status !== "frozen" && unit.status !== "retired" ? (
                        <button
                          onClick={() => void action(unit, "freeze")}
                          disabled={busy}
                        >
                          Freeze
                        </button>
                      ) : unit.status === "frozen" ? (
                        <button
                          onClick={() => void action(unit, "release")}
                          disabled={busy}
                        >
                          Release
                        </button>
                      ) : null}
                      {unit.status !== "disabled" &&
                      unit.status !== "retired" ? (
                        <button
                          onClick={() => void setUnitStatus(unit, "disabled")}
                          disabled={busy}
                        >
                          Disable
                        </button>
                      ) : null}
                      <button
                        onClick={() => void action(unit, "replace")}
                        disabled={busy}
                      >
                        Replace
                      </button>
                      {unit.status === "active" ? (
                        <button
                          onClick={() => void action(unit, "transfer")}
                          disabled={busy}
                        >
                          Transfer
                        </button>
                      ) : null}
                      {unit.status !== "retired" ? (
                        <button
                          onClick={() => void rotateResolver(unit)}
                          disabled={busy}
                        >
                          Security reset URL
                        </button>
                      ) : null}
                      {!experienceId && unit.status !== "retired" ? (
                        <button
                          className="danger"
                          onClick={() => openReset(unit)}
                          disabled={busy}
                        >
                          Reset claim
                        </button>
                      ) : null}
                      {unit.status !== "retired" ? (
                        <button
                          className="danger"
                          onClick={() => void setUnitStatus(unit, "retired")}
                          disabled={busy}
                        >
                          Retire
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
              {!loading && !units.length ? (
                <tr>
                  <td colSpan={6}>
                    <p className="admin-empty">
                      No NFC products match this search.
                    </p>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
          {loading ? (
            <p className="admin-empty">Loading secure NFC inventory…</p>
          ) : null}
        </div>
      </section>
      {resetUnit ? (
        <div
          className="taplex-modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !busy)
              setResetUnit(null);
          }}
        >
          <section
            className="taplex-confirm-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="reset-tag-title"
          >
            <button
              className="taplex-modal-close"
              type="button"
              aria-label="Close reset dialog"
              onClick={() => setResetUnit(null)}
              disabled={busy}
            >
              ×
            </button>
            <span className="taplex-modal-eyebrow">
              ADMIN ONLY · RELEASE CLAIM
            </span>
            <h2 id="reset-tag-title">Reset {resetUnit.serialNumber}?</h2>
            <p>
              This will remove the current profile connection from this tag and
              return it to the signup/claim flow. The NFC/QR URL will stay the
              same.
            </p>
            <dl className="taplex-modal-summary">
              <div>
                <dt>Current status</dt>
                <dd>{resetUnit.status}</dd>
              </div>
              <div>
                <dt>Connected profile</dt>
                <dd>
                  {resetUnit.profileHandle
                    ? `@${resetUnit.profileHandle}`
                    : "None"}
                </dd>
              </div>
            </dl>
            <label className="taplex-modal-field">
              <span>
                Reset reason <small>Optional · saved to audit log</small>
              </span>
              <textarea
                value={resetReason}
                maxLength={240}
                placeholder="Testing complete, customer replacement, support request…"
                onChange={(event) => setResetReason(event.target.value)}
              />
            </label>
            {resetUnit.status === "frozen" ? (
              <label className="taplex-frozen-warning">
                <input
                  type="checkbox"
                  checked={confirmFrozenReset}
                  onChange={(event) =>
                    setConfirmFrozenReset(event.target.checked)
                  }
                />
                <span>
                  <b>Extra frozen-tag warning</b>
                  <small>
                    This tag is frozen. I understand resetting it will make its
                    unchanged permanent URL claimable again.
                  </small>
                </span>
              </label>
            ) : null}
            <div className="taplex-modal-actions">
              <button
                type="button"
                className="quiet"
                onClick={() => setResetUnit(null)}
                disabled={busy}
              >
                Cancel
              </button>
              <button
                type="button"
                className="danger"
                onClick={() => void confirmReset()}
                disabled={
                  busy || (resetUnit.status === "frozen" && !confirmFrozenReset)
                }
              >
                {busy ? "Resetting securely…" : "Reset Tag"}
              </button>
            </div>
          </section>
        </div>
      ) : null}
      {toast ? (
        <div
          className={`taplex-toast ${toast.kind}`}
          role={toast.kind === "error" ? "alert" : "status"}
        >
          <span>{toast.kind === "success" ? "✓" : "!"}</span>
          <p>{toast.message}</p>
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => setToast(null)}
          >
            ×
          </button>
        </div>
      ) : null}
    </>
  );
}

function csvCell(value: string) {
  return `"${value.replace(/"/g, '""')}"`;
}
function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
