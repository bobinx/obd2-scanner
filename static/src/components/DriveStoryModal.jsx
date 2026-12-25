import { formatDuration } from "../domain/driveMetrics.js";

export function DriveStoryModal({ story, onClose, onDone }) {
  if (!story) return null;

  return (
    <div role="dialog" aria-modal="true" aria-label="Drive Story" className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
      <div className="bg-panel border border-borderc rounded-xl w-full max-w-md p-4 space-y-3">
        <div className="flex items-center justify-between border-b border-borderc pb-2.5">
          <div>
            <h3 className="text-sm font-semibold text-white">Drive summary</h3>
            <p className="text-[11px] text-slate-400">{story.vehicleName}</p>
          </div>
          <button onClick={onClose} className="text-xs text-slate-400 hover:text-white px-2 py-1">Close</button>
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
          <div className="bg-slatebg border border-borderc rounded-lg p-2.5">
            <div className="text-slate-400 text-[11px]">Fuel Cost</div>
            <div className="text-base font-bold font-mono text-rose-300 mt-0.5">
              {story.tripCostInr != null ? `₹${Number(story.tripCostInr).toFixed(2)}` : "--"}
            </div>
          </div>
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
        </div>
        <div className="flex justify-end gap-2 pt-2 border-t border-borderc">
          <button
            onClick={onDone}
            className="bg-sky-700 hover:bg-sky-600 text-white px-4 py-2 rounded-lg text-xs font-semibold"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
