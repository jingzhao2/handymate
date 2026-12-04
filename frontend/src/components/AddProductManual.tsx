/* © 2026 Lonrú Consulting Ltd. | Active Architecture™ Powered by Lonrú Studios™ */
"use client";

import { useState, useEffect, useCallback, useRef } from "react";

// Base URL of the HandyMate backend (Express/WebSocket server).
const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8080";

interface ManualProject {
    slug: string;
    hasManual: boolean;
    hasRules: boolean;
    hasInventory: boolean;
}

interface AddManualResponse {
    projectSlug?: string;
    savedTo?: string;
    warnings?: string[];
    error?: string;
}

type AddStatus =
    | { kind: "idle" }
    | { kind: "busy"; message: string }
    | { kind: "saved"; slug: string; savedTo?: string; warnings: string[] }
    | { kind: "error"; message: string; warnings: string[] };

export default function AddProductManual() {
    const [manualUrl, setManualUrl] = useState("");
    const [projectName, setProjectName] = useState("");
    const [status, setStatus] = useState<AddStatus>({ kind: "idle" });
    const [projects, setProjects] = useState<ManualProject[]>([]);
    const convertTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const loadProjects = useCallback(async () => {
        try {
            const res = await fetch(`${API_BASE_URL}/api/projects`);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const data = await res.json();
            if (Array.isArray(data?.projects)) {
                setProjects(data.projects);
            }
        } catch (e) {
            // Backend not reachable yet — leave the list empty.
            console.error("Failed to load manual projects", e);
        }
    }, []);

    useEffect(() => {
        loadProjects();
    }, [loadProjects]);

    useEffect(() => {
        return () => {
            if (convertTimerRef.current) clearTimeout(convertTimerRef.current);
        };
    }, []);

    const handleAddProduct = async (e: React.FormEvent) => {
        e.preventDefault();
        const url = manualUrl.trim();
        const name = projectName.trim();
        if (!url || !name) return;

        setStatus({ kind: "busy", message: "Fetching manual…" });
        // The backend fetches, then converts with Gemini — reflect the
        // second stage on a timer since it is a single request.
        convertTimerRef.current = setTimeout(() => {
            setStatus({ kind: "busy", message: "Converting to knowledge format…" });
        }, 5000);

        try {
            const res = await fetch(`${API_BASE_URL}/api/projects/manual`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ url, projectName: name }),
            });
            const data: AddManualResponse = await res.json().catch(() => ({}));

            if (!res.ok || data.error) {
                setStatus({
                    kind: "error",
                    message: data.error || `Request failed (HTTP ${res.status})`,
                    warnings: data.warnings ?? [],
                });
                return;
            }

            setStatus({
                kind: "saved",
                slug: data.projectSlug || name,
                savedTo: data.savedTo,
                warnings: data.warnings ?? [],
            });
            setManualUrl("");
            setProjectName("");
            await loadProjects();
        } catch (err) {
            console.error("Failed to add product manual", err);
            setStatus({
                kind: "error",
                message: "Could not reach the HandyMate backend. Is it running on port 8080?",
                warnings: [],
            });
        } finally {
            if (convertTimerRef.current) {
                clearTimeout(convertTimerRef.current);
                convertTimerRef.current = null;
            }
        }
    };

    const isBusy = status.kind === "busy";

    const indicator = (present: boolean, label: string) => (
        <span
            key={label}
            className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md border text-[10px] font-bold uppercase tracking-wide ${
                present
                    ? "bg-teal-500/15 border-teal-500/30 text-teal-300"
                    : "bg-teal-950/40 border-teal-800/40 text-teal-600/70"
            }`}
        >
            <span className={`w-1.5 h-1.5 rounded-full ${present ? "bg-teal-400" : "bg-teal-800"}`}></span>
            {label}
        </span>
    );

    return (
        <div className="mt-8">
            <h2 className="text-[10px] uppercase tracking-widest text-teal-400/70 font-bold mb-3">Product Manuals</h2>

            <form onSubmit={handleAddProduct} className="flex flex-col gap-2">
                <input
                    type="text"
                    value={projectName}
                    onChange={(e) => setProjectName(e.target.value)}
                    placeholder="Project name (e.g. Delta Kahn Faucet)"
                    disabled={isBusy}
                    className="w-full bg-teal-950/50 border border-teal-700/50 rounded-lg px-3 py-2 text-base sm:text-xs text-white focus:outline-none focus:border-teal-400 placeholder:text-teal-700/80 disabled:opacity-50"
                />
                <input
                    type="url"
                    value={manualUrl}
                    onChange={(e) => setManualUrl(e.target.value)}
                    placeholder="Product manual URL (page or PDF link)"
                    disabled={isBusy}
                    className="w-full bg-teal-950/50 border border-teal-700/50 rounded-lg px-3 py-2 text-base sm:text-xs text-white focus:outline-none focus:border-teal-400 placeholder:text-teal-700/80 disabled:opacity-50"
                />
                <button
                    type="submit"
                    disabled={isBusy || !manualUrl.trim() || !projectName.trim()}
                    className="w-full bg-teal-700/50 hover:bg-teal-600 text-teal-100 rounded-lg px-4 py-2 text-xs font-bold transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
                >
                    {isBusy ? (
                        <>
                            <span className="w-3.5 h-3.5 border-2 border-teal-700 border-t-teal-300 rounded-full animate-spin"></span>
                            Adding…
                        </>
                    ) : (
                        "Add product"
                    )}
                </button>
            </form>

            {status.kind === "busy" && (
                <p className="mt-3 text-xs text-teal-300/80 font-medium animate-pulse">{status.message}</p>
            )}

            {status.kind === "saved" && (
                <div className="mt-3 bg-teal-500/10 border border-teal-500/30 rounded-lg px-3 py-2.5">
                    <p className="text-xs font-bold text-teal-300">
                        Saved ✓ Project “{status.slug}” is ready.
                    </p>
                    {status.savedTo && (
                        <p className="text-[11px] text-teal-200/60 mt-1 break-all">{status.savedTo}</p>
                    )}
                    {status.warnings.map((w, i) => (
                        <p key={i} className="text-[11px] text-amber-300/90 mt-1 leading-relaxed">{w}</p>
                    ))}
                </div>
            )}

            {status.kind === "error" && (
                <div className="mt-3 bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2.5">
                    <p className="text-xs font-bold text-red-300 leading-relaxed">{status.message}</p>
                    {status.warnings.map((w, i) => (
                        <p key={i} className="text-[11px] text-amber-300/90 mt-1 leading-relaxed">{w}</p>
                    ))}
                </div>
            )}

            {projects.length > 0 && (
                <ul className="space-y-2 mt-4">
                    {projects.map((proj) => (
                        <li
                            key={proj.slug}
                            className="bg-teal-800/30 px-3 py-2.5 rounded-xl border border-teal-700/30 shadow-sm"
                        >
                            <div className="text-sm font-medium text-teal-100 truncate mb-2">{proj.slug}</div>
                            <div className="flex flex-wrap gap-1.5">
                                {indicator(proj.hasManual, "Manual")}
                                {indicator(proj.hasRules, "Rules")}
                                {indicator(proj.hasInventory, "Inventory")}
                            </div>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}
