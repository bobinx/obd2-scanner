const { useState, useEffect, useRef } = React;

const DEFAULT_CAR_FORM = {
  name: "",
  displacement_cc: "1200",
  cylinders: "4",
  has_turbo: false,
  fuel: "petrol",
  redline_rpm: "6500",
  max_boost_psi: "15",
};

export function CarBuilderModal({ open, editingCar, onClose, onSave }) {
  const [carForm, setCarForm] = useState(DEFAULT_CAR_FORM);
  const [nameError, setNameError] = useState("");
  const nameInputRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    setNameError("");
    if (editingCar) {
      setCarForm({
        name: editingCar.name || "",
        displacement_cc: String(editingCar.displacement_cc ?? 1200),
        cylinders: String(editingCar.cylinders ?? 4),
        has_turbo: Boolean(editingCar.has_turbo),
        fuel: editingCar.fuel || "petrol",
        redline_rpm: String(editingCar.redline_rpm ?? 6500),
        max_boost_psi: String(editingCar.max_boost_psi ?? 15),
      });
    } else {
      setCarForm(DEFAULT_CAR_FORM);
    }
    const frame = requestAnimationFrame(() => nameInputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open, editingCar]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleSubmit = (e) => {
    e.preventDefault();
    const name = carForm.name.trim();
    if (!name) {
      setNameError("Enter a car name.");
      nameInputRef.current?.focus();
      return;
    }
    setNameError("");
    const id = editingCar?.id || `custom_${Date.now()}`;
    onSave({
      id,
      name,
      displacement_cc: Math.max(200, Number(carForm.displacement_cc) || 1000),
      cylinders: Math.max(1, Number(carForm.cylinders) || 4),
      has_turbo: Boolean(carForm.has_turbo),
      fuel: carForm.fuel || "petrol",
      redline_rpm: Math.max(2000, Number(carForm.redline_rpm) || 6500),
      max_boost_psi: carForm.has_turbo ? (Number(carForm.max_boost_psi) || 15) : null,
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Custom Car Builder"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
    >
      <form
        noValidate
        onSubmit={handleSubmit}
        className="bg-panel border border-borderc rounded-xl w-full max-w-md max-h-[calc(100dvh-env(safe-area-inset-top)-env(safe-area-inset-bottom)-2rem)] overflow-y-auto p-4 space-y-3"
      >
        <div className="flex items-center justify-between border-b border-borderc pb-2.5">
          <h3 className="text-sm font-semibold text-white">{editingCar ? "Edit Custom Car" : "Add Custom Car"}</h3>
          <button type="button" onClick={onClose} className="text-xs text-slate-400 hover:text-white px-2 py-1 min-h-[40px]">Close</button>
        </div>
        <div className="space-y-2.5 text-xs">
          <div>
            <label htmlFor="car-name" className="block text-slate-400 mb-1">Car Name</label>
            <input
              ref={nameInputRef}
              id="car-name"
              required
              aria-invalid={Boolean(nameError)}
              aria-describedby={nameError ? "car-name-error" : undefined}
              value={carForm.name}
              onChange={(e) => {
                setCarForm((f) => ({ ...f, name: e.target.value }));
                if (nameError && e.target.value.trim()) setNameError("");
              }}
              placeholder="e.g. Swift Dzire 1.2 K12"
              className="w-full bg-slatebg border border-slate-700 rounded-lg px-3 py-2 text-base sm:text-sm text-slate-100"
            />
            {nameError && (
              <p id="car-name-error" role="alert" className="text-[11px] text-rose-300 mt-1">
                {nameError}
              </p>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="car-displacement" className="block text-slate-400 mb-1">Displacement (cc)</label>
              <input
                id="car-displacement"
                type="number"
                min="200"
                max="8000"
                value={carForm.displacement_cc}
                onChange={(e) => setCarForm((f) => ({ ...f, displacement_cc: e.target.value }))}
                className="w-full bg-slatebg border border-slate-700 rounded-lg px-3 py-2 text-base sm:text-sm text-slate-100 font-mono"
              />
            </div>
            <div>
              <label htmlFor="car-cylinders" className="block text-slate-400 mb-1">Cylinders</label>
              <input
                id="car-cylinders"
                type="number"
                min="1"
                max="12"
                value={carForm.cylinders}
                onChange={(e) => setCarForm((f) => ({ ...f, cylinders: e.target.value }))}
                className="w-full bg-slatebg border border-slate-700 rounded-lg px-3 py-2 text-base sm:text-sm text-slate-100 font-mono"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="car-fuel" className="block text-slate-400 mb-1">Fuel Type</label>
              <select
                id="car-fuel"
                value={carForm.fuel}
                onChange={(e) => {
                  const nextFuel = e.target.value;
                  setCarForm((f) => {
                    let nextRedline = f.redline_rpm;
                    if (nextFuel === "diesel" && String(f.redline_rpm) === "6500") nextRedline = "4500";
                    else if ((nextFuel === "petrol" || nextFuel === "e20") && String(f.redline_rpm) === "4500") nextRedline = "6500";
                    return { ...f, fuel: nextFuel, redline_rpm: nextRedline };
                  });
                }}
                className="w-full bg-slatebg border border-slate-700 rounded-lg px-3 py-2 text-base sm:text-sm text-slate-100"
              >
                <option value="petrol">Petrol</option>
                <option value="e20">E20</option>
                <option value="diesel">Diesel</option>
              </select>
            </div>
            <div>
              <label htmlFor="car-redline" className="block text-slate-400 mb-1">Redline (RPM)</label>
              <input
                id="car-redline"
                type="number"
                min="2000"
                max="12000"
                value={carForm.redline_rpm}
                onChange={(e) => setCarForm((f) => ({ ...f, redline_rpm: e.target.value }))}
                className="w-full bg-slatebg border border-slate-700 rounded-lg px-3 py-2 text-base sm:text-sm text-slate-100 font-mono"
              />
            </div>
          </div>
          <div className="flex items-center justify-between gap-3 pt-1">
            <label htmlFor="car-turbo" className="inline-flex items-center gap-2 text-slate-200 cursor-pointer">
              <input
                id="car-turbo"
                type="checkbox"
                checked={carForm.has_turbo}
                onChange={(e) => setCarForm((f) => ({ ...f, has_turbo: e.target.checked }))}
                className="w-4 h-4 accent-sky-500"
              />
              Turbocharged
            </label>
            {carForm.has_turbo && (
              <div className="flex items-center gap-2">
                <label htmlFor="car-max-boost" className="text-slate-400">Max Boost (psi)</label>
                <input
                  id="car-max-boost"
                  type="number"
                  min="1"
                  max="45"
                  step="0.5"
                  value={carForm.max_boost_psi}
                  onChange={(e) => setCarForm((f) => ({ ...f, max_boost_psi: e.target.value }))}
                  className="w-20 bg-slatebg border border-slate-700 rounded-lg px-2.5 py-1.5 text-base sm:text-sm text-slate-100 font-mono"
                />
              </div>
            )}
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-2 border-t border-borderc">
          <button type="button" onClick={onClose} className="bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 px-3.5 py-2 rounded-lg text-xs font-medium min-h-[40px]">
            Cancel
          </button>
          <button type="submit" className="bg-sky-700 hover:bg-sky-600 text-white px-4 py-2 rounded-lg text-xs font-semibold min-h-[40px]">
            Save Car
          </button>
        </div>
      </form>
    </div>
  );
}
