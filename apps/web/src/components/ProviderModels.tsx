import { useLocale } from "./Locale";
import { useState } from "react";
import { providerModelIds } from "../state/agent-settings";

export function ProviderModels({
  value,
  onChange,
  discovered,
  canDiscover,
  onDiscover,
}: {
  value: string;
  onChange: (value: string) => void;
  discovered: Array<{ id: string; name?: string }>;
  canDiscover: boolean;
  onDiscover: () => Promise<void>;
}) {
  const { t: tr } = useLocale();
  const [view, setView] = useState<"selected" | "discover" | "edit">(
    "selected",
  );
  const [query, setQuery] = useState("");
  const ids = providerModelIds(value);
  const updateIds = (next: string[]) => onChange(next.join("\n"));
  const visibleModels = discovered.filter(({ id, name }) =>
    (id + " " + (name ?? ""))
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  const unselectedMatches = visibleModels.filter(({ id }) => !ids.includes(id));

  return (
    <section
      className="fq-settings-model-selection"
      aria-labelledby="fq-settings-provider-models"
    >
      <div className="fq-settings-section-header">
        <h3 id="fq-settings-provider-models">
          {view === "discover"
            ? tr("Discovered models")
            : view === "edit"
              ? "Edit model IDs"
              : "Selected models"}
        </h3>
        <div className="fq-settings-model-actions">
          {view === "selected" ? (
            <>
              <button onClick={() => setView("edit")}>Edit IDs</button>
              <button
                title="Contacts the selected provider"
                disabled={!canDiscover}
                onClick={() => {
                  setQuery("");
                  setView("discover");
                  void onDiscover();
                }}
              >
                {tr("Discover models")}
              </button>
            </>
          ) : (
            <button onClick={() => setView("selected")}>{tr("Done")}</button>
          )}
        </div>
      </div>
      {view === "edit" ? (
        <>
          <label className="fq-settings-model-editor">
            {tr("Model IDs")}
            <textarea
              aria-label="Provider model IDs"
              rows={6}
              value={value}
              onChange={(event) => onChange(event.target.value)}
              placeholder="model-id"
              spellCheck={false}
            />
          </label>
          <small>
            One per line. The first is the default for new sessions.
          </small>
        </>
      ) : view === "discover" ? (
        <>
          {!!discovered.length && (
            <>
              <label className="fq-settings-model-search">
                {tr("Search discovered models")}
                <input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </label>
              <button
                className="fq-settings-select-all"
                disabled={!unselectedMatches.length}
                onClick={() =>
                  updateIds([...ids, ...unselectedMatches.map(({ id }) => id)])
                }
              >
                {query.trim() ? "Select all matches" : tr("Select all")}
              </button>
              <div className="fq-settings-discovered">
                {visibleModels.map(({ id, name }) => (
                  <label key={id}>
                    <input
                      type="checkbox"
                      checked={ids.includes(id)}
                      onChange={(event) =>
                        updateIds(
                          event.target.checked
                            ? [...ids, id]
                            : ids.filter((item) => item !== id),
                        )
                      }
                    />
                    <span>
                      {name || id}
                      {name && name !== id && <small>{id}</small>}
                    </span>
                  </label>
                ))}
                {!visibleModels.length && <p>No matching models.</p>}
              </div>
            </>
          )}
          <small className="fq-settings-model-count" aria-live="polite">
            {ids.length} selected
          </small>
        </>
      ) : ids.length ? (
        <ul className="fq-settings-selected-models">
          {ids.map((id, index) => (
            <li key={id}>
              <span>{id}</span>
              {index === 0 ? (
                <small>{tr("Default")}</small>
              ) : (
                <button
                  aria-label={`Set ${id} as default`}
                  onClick={() =>
                    updateIds([id, ...ids.filter((item) => item !== id)])
                  }
                >
                  Set default
                </button>
              )}
              <button
                aria-label={`Remove ${id}`}
                title="Remove model"
                onClick={() => updateIds(ids.filter((item) => item !== id))}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p>Discover models from this provider or enter model IDs.</p>
      )}
    </section>
  );
}
