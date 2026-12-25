const { useState, useEffect } = React;

export function EcuWriteSection({ unlocked, connected, isMobileLandscape, mobileTab, onClearDTCs, onLock, onError }) {
  const [clearArmed, setClearArmed] = useState(false);
  const [clearAckChecked, setClearAckChecked] = useState(false);
  const [clearTyped, setClearTyped] = useState("");

  useEffect(() => {
    if (!connected || !unlocked) {
      setClearArmed(false);
      setClearAckChecked(false);
      setClearTyped("");
    }
  }, [connected, unlocked]);

  if (!unlocked) return null;

  const resetClear = () => {
    setClearArmed(false);
    setClearAckChecked(false);
    setClearTyped("");
  };

  const handleConfirm = async () => {
    if (!clearAckChecked || clearTyped.trim().toUpperCase() !== "CLEAR") {
      onError("Check the acknowledgement box and type CLEAR to proceed.");
      return;
    }
    const ok = await onClearDTCs();
    if (ok) resetClear();
  };

  return (
    <section
      aria-label="ECU Write and Maintenance"
      className={`${!isMobileLandscape && mobileTab === "garage" ? "block" : "hidden"} lg:block bg-rose-950/20 border-2 border-rose-800/70 rounded-xl p-3.5 md:p-4 space-y-3`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <h2 className="text-sm font-semibold text-rose-200">ECU write</h2>
          <p className="text-xs text-slate-400">
            Mode 04 clears DTCs, turns off MIL, and resets readiness monitors.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => { setClearArmed((v) => !v); setClearAckChecked(false); setClearTyped(""); }}
            disabled={!connected}
            className="bg-rose-950 hover:bg-rose-900 border border-rose-700 text-rose-200 px-3.5 py-2 rounded-lg text-xs font-medium min-h-[38px] disabled:opacity-40"
          >
            {clearArmed ? "Cancel" : "Clear codes (Mode 04)"}
          </button>
          <button
            type="button"
            onClick={() => { resetClear(); onLock(); }}
            title="Hide ECU Write section"
            className="bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-300 px-3 py-2 rounded-lg text-xs min-h-[38px]"
          >
            Hide
          </button>
        </div>
      </div>

      {clearArmed && (
        <div className="bg-rose-950/40 border border-rose-700/70 rounded-lg p-3.5 space-y-3 text-xs">
          <div className="text-rose-200 font-semibold">
            Double confirmation required before writing to ECU (Mode 04)
          </div>
          <p className="text-slate-300">
            Clearing codes erases stored/pending DTCs, turns off the Check Engine Light, and resets all emissions readiness monitors (which can affect PUC until driven again).
          </p>
          <label className="flex items-center gap-2 text-slate-200 cursor-pointer py-1">
            <input
              type="checkbox"
              checked={clearAckChecked}
              onChange={(e) => setClearAckChecked(e.target.checked)}
              className="w-4 h-4 accent-rose-500"
            />
            1. I understand this writes to the ECU and resets readiness monitors.
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="clear-confirm-input" className="text-slate-300">2. Type <strong>CLEAR</strong> to confirm:</label>
            <input
              id="clear-confirm-input"
              value={clearTyped}
              onChange={(e) => setClearTyped(e.target.value)}
              placeholder="CLEAR"
              className="bg-slatebg border border-rose-700 rounded-lg px-2.5 py-1.5 font-mono text-base sm:text-xs text-white w-32 min-h-[38px]"
            />
            <button
              type="button"
              onClick={handleConfirm}
              disabled={!clearAckChecked || clearTyped.trim().toUpperCase() !== "CLEAR"}
              className="bg-rose-600 hover:bg-rose-500 text-white font-semibold px-3.5 py-2 rounded-lg min-h-[38px] disabled:opacity-40"
            >
              Confirm
            </button>
            <button
              type="button"
              onClick={resetClear}
              className="bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 px-3 py-2 rounded-lg min-h-[38px]"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
