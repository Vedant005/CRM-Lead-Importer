"use client";

import React, { useState, useEffect } from "react";
import { Plus, Trash2, Sparkles, Save, Layers, CheckCircle2, AlertCircle } from "lucide-react";
import { SchemaField, TargetSchema } from "../types/crm";
import { deleteSchemaById, fetchSchemas, inferSchemaFromJson, saveSchema } from "../lib/api";

interface SchemaBuilderViewProps {
  onSelectSchemaForImport?: (schemaId: string) => void;
}

export const SchemaBuilderView: React.FC<SchemaBuilderViewProps> = ({
  onSelectSchemaForImport,
}) => {
  const [schemas, setSchemas] = useState<TargetSchema[]>([]);
  const [selectedSchema, setSelectedSchema] = useState<TargetSchema | null>(null);
  const [sampleJsonText, setSampleJsonText] = useState<string>(
    '{\n  "invoice_id": "INV-1024",\n  "customer_email": "billing@acme.com",\n  "amount": 299.5,\n  "due_date": "2026-06-30",\n  "paid": true\n}'
  );
  const [newSchemaName, setNewSchemaName] = useState("");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadAll = async () => {
    const list = await fetchSchemas();
    setSchemas(list);
    if (list.length > 0 && !selectedSchema) {
      setSelectedSchema(list[0]);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleCreateFromJson = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const parsed = JSON.parse(sampleJsonText);
      const name = newSchemaName.trim() || "Custom Schema";
      const id = name.toLowerCase().replace(/[^a-z0-9]+/g, "_") + "_" + Date.now().toString().slice(-4);
      const inferred = await inferSchemaFromJson(id, name, parsed);
      const saved = await saveSchema(inferred);
      await loadAll();
      setSelectedSchema(saved);
      setNewSchemaName("");
      setStatusMsg(`Created schema "${saved.name}" with ${saved.fields.length} fields.`);
    } catch (err: any) {
      setErrorMsg(err.message || "Invalid JSON sample");
    }
  };

  const handleAddField = () => {
    if (!selectedSchema) return;
    const newField: SchemaField = {
      key: `field_${selectedSchema.fields.length + 1}`,
      label: `Field ${selectedSchema.fields.length + 1}`,
      type: "string",
      required: false,
    };
    setSelectedSchema({ ...selectedSchema, fields: [...selectedSchema.fields, newField] });
  };

  const handleSaveSelected = async () => {
    if (!selectedSchema) return;
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const saved = await saveSchema(selectedSchema);
      await loadAll();
      setSelectedSchema(saved);
      setStatusMsg(`Saved "${saved.name}" (${saved.fields.length} fields).`);
    } catch (err: any) {
      setErrorMsg(err.message || "Failed to save schema");
    }
  };

  const handleDelete = async (id: string) => {
    await deleteSchemaById(id);
    setSelectedSchema(null);
    await loadAll();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Universal Schema Studio</h1>
        <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
          Define any target schema, infer fields from sample JSON, and persist with Prisma.
        </p>
      </div>

      {statusMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          <span>{statusMsg}</span>
        </div>
      )}
      {errorMsg && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600" />
          <span>{errorMsg}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="space-y-4">
          <div className="bg-white border border-slate-200/80 rounded-2xl p-4 space-y-2">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
              Registered Schemas ({schemas.length})
            </div>
            {schemas.map((s) => (
              <div
                key={s.id}
                onClick={() => setSelectedSchema(s)}
                className={`p-3 rounded-xl border cursor-pointer transition-all flex items-center justify-between ${
                  selectedSchema?.id === s.id
                    ? "border-[#0f5c53] bg-teal-50/50"
                    : "border-slate-200/80 hover:border-slate-300"
                }`}
              >
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 truncate flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-[#0f5c53] shrink-0" />
                    {s.name}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">
                    {s.id} • {s.fields.length} fields
                  </div>
                </div>
                {!s.id.endsWith("_v1") && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDelete(s.id);
                    }}
                    className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg"
                    title="Delete custom schema"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className="bg-white border border-slate-200/80 rounded-2xl p-4 space-y-3">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-[#f87146]" />
              Infer Schema from Sample JSON
            </div>
            <input
              type="text"
              placeholder="Schema Name (e.g. Invoices)"
              value={newSchemaName}
              onChange={(e) => setNewSchemaName(e.target.value)}
              className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl focus:outline-none focus:border-[#0f5c53]"
            />
            <textarea
              rows={6}
              value={sampleJsonText}
              onChange={(e) => setSampleJsonText(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-xl focus:outline-none focus:border-[#0f5c53]"
            />
            <button
              onClick={handleCreateFromJson}
              className="w-full py-2 rounded-xl bg-[#0f5c53] text-white text-xs font-semibold hover:bg-[#0a443d] transition-colors flex items-center justify-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Generate & Save Schema
            </button>
          </div>
        </div>

        <div className="lg:col-span-2 bg-white border border-slate-200/80 rounded-2xl p-5 space-y-4">
          {selectedSchema ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
                <div>
                  <h2 className="text-base font-bold text-slate-900">{selectedSchema.name}</h2>
                  <p className="text-xs text-slate-500">
                    ID: <code className="bg-slate-100 px-1.5 py-0.5 rounded">{selectedSchema.id}</code>
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {onSelectSchemaForImport && (
                    <button
                      onClick={() => onSelectSchemaForImport(selectedSchema.id)}
                      className="px-3 py-1.5 rounded-xl bg-orange-50 text-[#f87146] border border-orange-200 text-xs font-semibold hover:bg-orange-100"
                    >
                      Import with this Schema
                    </button>
                  )}
                  <button
                    onClick={handleAddField}
                    className="px-3 py-1.5 rounded-xl bg-slate-100 text-slate-700 text-xs font-semibold hover:bg-slate-200 flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Field
                  </button>
                  <button
                    onClick={handleSaveSelected}
                    className="px-3 py-1.5 rounded-xl bg-[#0f5c53] text-white text-xs font-semibold hover:bg-[#0a443d] flex items-center gap-1"
                  >
                    <Save className="w-3.5 h-3.5" /> Save
                  </button>
                </div>
              </div>

              <div className="space-y-2 max-h-[520px] overflow-y-auto pr-1">
                {selectedSchema.fields.map((field, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-12 gap-2 items-center p-2.5 rounded-xl border border-slate-100 bg-slate-50/50"
                  >
                    <input
                      value={field.key}
                      onChange={(e) => {
                        const updated = [...selectedSchema.fields];
                        updated[idx] = { ...field, key: e.target.value };
                        setSelectedSchema({ ...selectedSchema, fields: updated });
                      }}
                      placeholder="key"
                      className="col-span-3 px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-lg"
                    />
                    <input
                      value={field.label}
                      onChange={(e) => {
                        const updated = [...selectedSchema.fields];
                        updated[idx] = { ...field, label: e.target.value };
                        setSelectedSchema({ ...selectedSchema, fields: updated });
                      }}
                      placeholder="Label"
                      className="col-span-3 px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                    />
                    <select
                      value={field.type}
                      onChange={(e) => {
                        const updated = [...selectedSchema.fields];
                        updated[idx] = { ...field, type: e.target.value as SchemaField["type"] };
                        setSelectedSchema({ ...selectedSchema, fields: updated });
                      }}
                      className="col-span-3 px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                    >
                      <option value="string">string</option>
                      <option value="email">email</option>
                      <option value="phone">phone</option>
                      <option value="number">number</option>
                      <option value="boolean">boolean</option>
                      <option value="date">date</option>
                      <option value="enum">enum</option>
                      <option value="url">url</option>
                    </select>
                    <label className="col-span-2 flex items-center gap-1 text-[11px] text-slate-600">
                      <input
                        type="checkbox"
                        checked={Boolean(field.required)}
                        onChange={(e) => {
                          const updated = [...selectedSchema.fields];
                          updated[idx] = { ...field, required: e.target.checked };
                          setSelectedSchema({ ...selectedSchema, fields: updated });
                        }}
                      />
                      Required
                    </label>
                    <button
                      onClick={() => {
                        const updated = selectedSchema.fields.filter((_, i) => i !== idx);
                        setSelectedSchema({ ...selectedSchema, fields: updated });
                      }}
                      className="col-span-1 p-1 text-slate-400 hover:text-rose-600 flex justify-center"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="text-center py-12 text-xs text-slate-400">
              Select a schema on the left to inspect or edit fields.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
