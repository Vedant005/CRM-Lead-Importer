"use client";

import React, { useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import {
  JobDetail,
  JobSummary,
  QuarantinedRowItem,
  fetchJobDetail,
  fetchJobs,
  resolveQuarantinedRow,
} from "../lib/api";

export const JobsAndQuarantineView: React.FC = () => {
  const [jobs, setJobs] = useState<JobSummary[]>([]);
  const [selectedJob, setSelectedJob] = useState<JobDetail | null>(null);
  const [editingDrafts, setEditingDrafts] = useState<Record<string, Record<string, unknown>>>({});
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadJobs = async () => {
    const list = await fetchJobs();
    setJobs(list);
    if (list.length > 0 && !selectedJob) {
      loadDetail(list[0].id);
    }
  };

  const loadDetail = async (jobId: string) => {
    try {
      const detail = await fetchJobDetail(jobId);
      setSelectedJob(detail);
      const drafts: Record<string, Record<string, unknown>> = {};
      detail.quarantinedRows.forEach((q) => {
        drafts[q.id] = { ...q.draft };
      });
      setEditingDrafts(drafts);
    } catch (err: any) {
      setError(err.message);
    }
  };

  useEffect(() => {
    loadJobs();
  }, []);

  const handleResolve = async (row: QuarantinedRowItem) => {
    if (!selectedJob) return;
    setError(null);
    setFeedback(null);
    try {
      await resolveQuarantinedRow(selectedJob.id, row.id, editingDrafts[row.id] || row.draft);
      setFeedback(`Row #${row.rowIndex} validated and moved to clean imported records.`);
      await loadDetail(selectedJob.id);
      await loadJobs();
    } catch (err: any) {
      setError(err.message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
            Jobs & HITL Quarantine Queue
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Inspect persisted import runs, AI token telemetry, and resolve low-confidence rows inline.
          </p>
        </div>
        <button
          onClick={loadJobs}
          className="px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1.5"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Refresh
        </button>
      </div>

      {feedback && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          <span>{feedback}</span>
        </div>
      )}
      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-600" />
          <span>{error}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="bg-white border border-slate-200/80 rounded-2xl p-4 space-y-2">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
            Recent Import Jobs ({jobs.length})
          </div>
          {jobs.length === 0 ? (
            <div className="text-xs text-slate-400 py-8 text-center">
              No persisted jobs yet. Run an import to see telemetry here.
            </div>
          ) : (
            jobs.map((job) => (
              <div
                key={job.id}
                onClick={() => loadDetail(job.id)}
                className={`p-3 rounded-xl border cursor-pointer transition-all ${
                  selectedJob?.id === job.id
                    ? "border-[#0f5c53] bg-teal-50/40"
                    : "border-slate-200/80 hover:border-slate-300"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-900 truncate">
                    {job.filename || job.id}
                  </span>
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-semibold">
                    {job.status}
                  </span>
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  Schema: <code className="text-[10px]">{job.schemaId}</code>
                </div>
                <div className="flex items-center gap-3 text-[11px] mt-1.5 text-slate-600">
                  <span className="text-emerald-700 font-medium">{job.importedCount} ok</span>
                  <span className="text-amber-700 font-medium">{job.quarantinedCount} review</span>
                  <span className="text-slate-400">{job.skippedCount} skip</span>
                </div>
              </div>
            ))
          )}
        </div>

        <div className="lg:col-span-2 bg-white border border-slate-200/80 rounded-2xl p-5 space-y-4">
          {selectedJob ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
                <div>
                  <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <Activity className="w-4 h-4 text-[#0f5c53]" />
                    {selectedJob.filename || selectedJob.id}
                  </h2>
                  <p className="text-xs text-slate-500 flex items-center gap-3 mt-1">
                    <span className="flex items-center gap-1">
                      <Clock className="w-3 h-3" /> {selectedJob.metrics?.durationMs ?? 0}ms
                    </span>
                    <span>
                      Deterministic: {selectedJob.metrics?.deterministicRows ?? 0} | LLM:{" "}
                      {selectedJob.metrics?.llmRows ?? 0} | Tokens:{" "}
                      {selectedJob.metrics?.totalTokens ?? 0}
                    </span>
                  </p>
                </div>
              </div>

              <div className="space-y-3">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Quarantined Rows Requiring Review (
                  {selectedJob.quarantinedRows.filter((q) => !q.resolved).length})
                </div>

                {selectedJob.quarantinedRows.filter((q) => !q.resolved).length === 0 ? (
                  <div className="p-6 rounded-xl bg-emerald-50/50 border border-emerald-100 text-center text-xs text-emerald-800 flex flex-col items-center gap-1.5">
                    <ShieldCheck className="w-5 h-5 text-emerald-600" />
                    <span>All rows in this job are clean or resolved!</span>
                  </div>
                ) : (
                  selectedJob.quarantinedRows
                    .filter((q) => !q.resolved)
                    .map((q) => {
                      const draft = editingDrafts[q.id] || q.draft;
                      return (
                        <div
                          key={q.id}
                          className="p-4 rounded-xl border border-amber-200 bg-amber-50/30 space-y-3"
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-slate-900">
                              Row #{q.rowIndex} (Confidence: {Math.round(q.confidence * 100)}%)
                            </span>
                            <button
                              onClick={() => handleResolve(q)}
                              className="px-3 py-1.5 rounded-lg bg-[#0f5c53] text-white text-xs font-semibold hover:bg-[#0a443d]"
                            >
                              Approve & Import
                            </button>
                          </div>
                          <div className="text-[11px] text-amber-800">
                            Reasons: {q.reasons.join(" | ")}
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {Object.entries(draft).map(([key, val]) => (
                              <label key={key} className="block">
                                <span className="text-[10px] font-mono text-slate-500">{key}</span>
                                <input
                                  value={String(val ?? "")}
                                  onChange={(e) =>
                                    setEditingDrafts((prev) => ({
                                      ...prev,
                                      [q.id]: { ...draft, [key]: e.target.value },
                                    }))
                                  }
                                  className="w-full mt-0.5 px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                                />
                              </label>
                            ))}
                          </div>
                        </div>
                      );
                    })
                )}
              </div>
            </>
          ) : (
            <div className="text-center py-12 text-xs text-slate-400">
              Select a job on the left to inspect metrics and quarantined rows.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
