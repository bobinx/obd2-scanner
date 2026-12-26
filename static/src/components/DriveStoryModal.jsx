import { formatDuration } from "../domain/driveMetrics.js";

const { useState, useEffect, useRef } = React;

function buildSummaryText(story) {
  const lines = [`Drive summary — ${story.vehicleName}`];
  lines.push(`Duration: ${formatDuration(story.durationS)}`);
  lines.push(`Raw samples: ${story.sampleCount ?? 0}`);
  if (story.tripKm != null) lines.push(`Distance: ${Number(story.tripKm).toFixed(2)} km`);
  if (story.tripCostInr != null) lines.push(`Fuel cost: ₹${Number(story.tripCostInr).toFixed(2)}`);
  if (story.driveScore != null) lines.push(`Driving score: ${story.driveScore} / 100`);
  if (story.tripAvgKml != null) lines.push(`Avg economy: ${Number(story.tripAvgKml).toFixed(1)} km/L`);
  if (story.maxSpeed != null) lines.push(`Max speed: ${Math.round(Number(story.maxSpeed))} km/h`);
  if (story.maxRpm != null) lines.push(`Max RPM: ${Math.round(Number(story.maxRpm))} rpm`);
  if (story.avgBatteryV != null) lines.push(`Avg battery: ${Number(story.avgBatteryV).toFixed(2)} V`);
  if (story.maxCoolantC != null) lines.push(`Max coolant: ${Math.round(Number(story.maxCoolantC))} °C`);
  return lines.join("\n");
}

export function DriveStoryModal({ story, onClose, onDone }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef(null);

  useEffect(() => {
    setCopied(false);
    clearTimeout(timerRef.current);
  }, [story]);

  const activeStoryRef = React.useRef(story);
  activeStoryRef.current = story;

  useEffect(() => () => clearTimeout(timerRef.current), []);

  useEffect(() => {
    if (!story) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      clearTimeout(timerRef.current);
    };
  }, [story, onClose]);

  if (!story) return null;

  const currentStory = story;
  const markCopied = () => {
    if (activeStoryRef.current !== currentStory) return;
    setCopied(true);
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setCopied(false), 2000);
  };

  const handleShare = async () => {
    const text = buildSummaryText(currentStory);
    try {
      if (navigator.share) {
        await navigator.share({ title: `Drive summary: ${currentStory.vehicleName}`, text });
        return;
      }
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        markCopied();
        return;
      }
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      markCopied();
    } catch (e) {
      if (e?.name === "AbortError") return;
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Drive summary"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
    >
      <div className="bg-panel border border-borderc rounded-xl w-full max-w-md p-4 space-y-3">
        <div className="flex items-center justify-between border-b border-borderc pb-2.5">
          <div>
            <h3 className="text-sm font-semibold text-white">Drive summary</h3>
            <p className="text-[11px] text-slate-400">{story.vehicleName}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-xs text-slate-400 hover:text-white px-2 py-1 min-h-[40px]"
          >
            Close
          </button>
        </div>
        <div className="grid grid-cols-2 gap-2.5 text-xs">
          <div className="bg-slatebg border border-borderc rounded-lg p-2.5">
            <div className="text-slate-400 text-[11px]">Duration</div>
            <div className="text-base font-bold font-mono text-white mt-0.5">{formatDuration(story.durationS)}</div>
          </div>
          <div className="bg-slatebg border border-borderc rounded-lg p-2.5">
            <div className="text-slate-400 text-[11px]">Raw Samples</div>
            <div className="text-base font-bold font-mono text-sky-300 mt-0.5">{story.sampleCount ?? 0}</div>
          </div>
          <div className="bg-slatebg border border-borderc rounded-lg p-2.5">
            <div className="text-slate-400 text-[11px]">Distance</div>
            <div className="text-base font-bold font-mono text-emerald-300 mt-0.5">
              {story.tripKm != null ? `${Number(story.tripKm).toFixed(2)} km` : "--"}
            </div>
          </div>
          {story.tripCostInr != null && (
            <div className="bg-slatebg border border-borderc rounded-lg p-2.5">
              <div className="text-slate-400 text-[11px]">Fuel Cost</div>
              <div className="text-base font-bold font-mono text-rose-300 mt-0.5">
                ₹{Number(story.tripCostInr).toFixed(2)}
              </div>
            </div>
          )}
          {story.driveScore != null && (
            <div className="bg-slatebg border border-borderc rounded-lg p-2.5">
              <div className="text-slate-400 text-[11px]">Driving Score</div>
              <div className="text-base font-bold font-mono text-amber-300 mt-0.5">{story.driveScore} / 100</div>
            </div>
          )}
          {story.tripAvgKml != null && (
            <div className="bg-slatebg border border-borderc rounded-lg p-2.5">
              <div className="text-slate-400 text-[11px]">Avg Economy</div>
              <div className="text-base font-bold font-mono text-emerald-300 mt-0.5">{Number(story.tripAvgKml).toFixed(1)} km/L</div>
            </div>
          )}
          {story.maxSpeed != null && (
            <div className="bg-slatebg border border-borderc rounded-lg p-2.5">
              <div className="text-slate-400 text-[11px]">Max Speed</div>
              <div className="text-base font-bold font-mono text-sky-300 mt-0.5">{Math.round(Number(story.maxSpeed))} km/h</div>
            </div>
          )}
          {story.maxRpm != null && (
            <div className="bg-slatebg border border-borderc rounded-lg p-2.5">
              <div className="text-slate-400 text-[11px]">Max RPM</div>
              <div className="text-base font-bold font-mono text-slate-100 mt-0.5">{Math.round(Number(story.maxRpm))} rpm</div>
            </div>
          )}
          {story.avgBatteryV != null && (
            <div className="bg-slatebg border border-borderc rounded-lg p-2.5">
              <div className="text-slate-400 text-[11px]">Avg Battery</div>
              <div className="text-base font-bold font-mono text-sky-300 mt-0.5">{Number(story.avgBatteryV).toFixed(2)} V</div>
            </div>
          )}
          {story.maxCoolantC != null && (
            <div className="bg-slatebg border border-borderc rounded-lg p-2.5">
              <div className="text-slate-400 text-[11px]">Max Coolant</div>
              <div className="text-base font-bold font-mono text-amber-300 mt-0.5">{Math.round(Number(story.maxCoolantC))} °C</div>
            </div>
          )}
        </div>
        <div className="flex justify-end gap-2 pt-2 border-t border-borderc">
          <button
            type="button"
            onClick={handleShare}
            className="bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 px-3.5 py-2 rounded-lg text-xs font-medium min-h-[40px]"
          >
            {copied ? "Copied" : "Share summary"}
          </button>
          <button
            type="button"
            onClick={onDone}
            className="bg-sky-700 hover:bg-sky-600 text-white px-4 py-2 rounded-lg text-xs font-semibold min-h-[40px]"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
