const { useState, useEffect } = React;

export function useSessions({ connected, mobileTab, onToast, onError }) {
  const [sessions, setSessions] = useState([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionsError, setSessionsError] = useState(null);
  const [pendingDeleteId, setPendingDeleteId] = useState(null);

  const fetchSessions = async () => {
    setSessionsLoading(true);
    setSessionsError(null);
    try {
      const res = await fetch("/api/sessions");
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || `Failed to load sessions (${res.status})`);
      setSessions(Array.isArray(data) ? data : (data.sessions || []));
    } catch (e) {
      setSessionsError(e.message || "Failed to load sessions");
    } finally {
      setSessionsLoading(false);
    }
  };

  useEffect(() => { fetchSessions(); }, [connected]);
  useEffect(() => { if (mobileTab === "trips") fetchSessions(); }, [mobileTab]);

  const exportSession = async (s) => {
    if (!s || s.sample_count === 0) return;
    const url = `/api/sessions/${s.id}/export`;
    if (window.webkit?.messageHandlers?.obdBridge) {
      try {
        const res = await fetch(url);
        if (!res.ok) {
          let detail = `Export failed (${res.status})`;
          try { const err = await res.json(); if (err?.detail) detail = err.detail; } catch {}
          throw new Error(detail);
        }
        onToast("Opened iOS share sheet");
      } catch (e) {
        onError(e.message || "Export failed");
      }
      return;
    }
    const a = document.createElement("a");
    a.href = url;
    a.download = "";
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const deleteSession = async (id) => {
    try {
      const res = await fetch(`/api/sessions/${id}`, { method: "DELETE" });
      if (!res.ok) {
        let detail = `Delete failed (${res.status})`;
        try { const err = await res.json(); if (err?.detail) detail = err.detail; } catch {}
        throw new Error(detail);
      }
      setPendingDeleteId(null);
      await fetchSessions();
      onToast("Session deleted");
    } catch (e) {
      setPendingDeleteId(null);
      onError(e.message || "Delete failed");
    }
  };

  return {
    sessions,
    sessionsLoading,
    sessionsError,
    pendingDeleteId,
    setSessionsError,
    setPendingDeleteId,
    fetchSessions,
    exportSession,
    deleteSession,
  };
}
