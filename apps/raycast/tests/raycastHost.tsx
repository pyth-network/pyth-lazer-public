import { afterEach, mock } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { cleanup } from "@testing-library/react";
import type { ReactNode } from "react";

GlobalRegistrator.register();

export const storage: { value: string | undefined } = { value: undefined };
export const cache = new Map<string, string>();
export const openSettings = mock(() => Promise.resolve());
export const launch = mock(() => Promise.resolve());
export const submit = mock((_values: { name: string; feeds: string[] }) =>
  Promise.resolve(),
);
export const edit = {
  feeds: mock<(feeds: string[]) => void>(),
  name: mock<(name: string) => void>(),
};
export const toast = mock((_options: { title: string }) => Promise.resolve());
export const pop = mock(() => undefined);
export const confirmReset = mock(async () => true);
export const search = mock<(query: string) => void>();
afterEach(() => {
  cleanup();
  storage.value = undefined;
  cache.clear();
  for (const spy of [openSettings, launch, pop, toast]) {
    spy.mockClear();
  }
  submit.mockReset();
  edit.feeds.mockReset();
  edit.name.mockReset();
});

const cacheListeners = new Set<() => void>();
class Cache {
  constructor(private readonly options?: { namespace?: string }) {}
  private readonly id = (key: string) =>
    `${this.options?.namespace ?? ""}:${key}`;
  get = (key: string) => cache.get(this.id(key));
  set = (key: string, value: string) => {
    cache.set(this.id(key), value);
    for (const listener of cacheListeners) {
      listener();
    }
  };
  subscribe = (listener: () => void) => {
    cacheListeners.add(listener);
    return () => cacheListeners.delete(listener);
  };
}

type Accessory = { tag?: string; text?: string | { value: string } };
type ElementProps = {
  detail?: ReactNode;
  description?: string;
  onSearchTextChange?: (query: string) => void;
  children?: ReactNode;
  accessories?: Accessory[];
  actions?: ReactNode;
  error?: string;
  metadata?: ReactNode;
  text?: string;
  title?: string;
  subtitle?: string;
};
function container({
  children,
  detail,
  description,
  accessories,
  error,
  metadata,
  text,
  actions,
  title,
  subtitle,
  onSearchTextChange,
}: ElementProps) {
  if (onSearchTextChange) {
    search.mockImplementation(onSearchTextChange);
  }
  return (
    <div>
      {title}
      {subtitle}
      {description && <span>{description}</span>}
      {accessories?.map((accessory) => {
        const label =
          typeof accessory.text === "object"
            ? accessory.text.value
            : (accessory.text ?? accessory.tag);
        return <span key={label}>{label}</span>;
      })}
      {error && <span>{error}</span>}
      {actions}
      {children}
      {detail}
      {metadata}
      {text}
    </div>
  );
}
function button({ title, onAction }: { title: string; onAction: () => void }) {
  return (
    <button onClick={onAction} type="button">
      {title}
    </button>
  );
}
function TextField({
  onChange,
  ...props
}: ElementProps & { onChange: (name: string) => void }) {
  edit.name.mockImplementation(onChange);
  return container(props);
}
function TagPicker({
  onChange,
  ...props
}: ElementProps & { onChange: (feeds: string[]) => void }) {
  edit.feeds.mockImplementation(onChange);
  return container(props);
}

// Raycast supplies this module at runtime. Render the native action and item props in Happy DOM.
// The unused names are ones @raycast/utils imports.
mock.module("@raycast/api", () => ({
  Action: Object.assign(button, {
    OpenInBrowser: button,
    Push: button,
    Style: { Destructive: "destructive" },
    SubmitForm: ({ onSubmit }: { onSubmit: typeof submit }) => {
      submit.mockImplementation(onSubmit);
      return null;
    },
  }),
  ActionPanel: Object.assign(container, {
    Section: container,
    Submenu: container,
  }),
  AI: {},
  Alert: { ActionStyle: { Destructive: "destructive" } },
  Cache,
  Clipboard: {},
  Color: {
    Green: "green",
    Orange: "orange",
    Red: "red",
    SecondaryText: "secondary",
  },
  confirmAlert: confirmReset,
  environment: {},
  Form: Object.assign(container, {
    Description: container,
    TagPicker: Object.assign(TagPicker, { Item: container }),
    TextField,
  }),
  getPreferenceValues: () => ({ apiKey: " test-key " }),
  Icon: {},
  Keyboard: { Shortcut: { Common: {} } },
  LaunchType: { UserInitiated: "user" },
  List: Object.assign(container, {
    EmptyView: container,
    Item: Object.assign(container, {
      Detail: Object.assign(container, {
        Metadata: Object.assign(container, {
          Label: container,
          Separator: container,
        }),
      }),
    }),
    Section: container,
  }),
  LocalStorage: {
    getItem: async () => storage.value,
    setItem: (_key: string, value: string) => {
      storage.value = value;
      return Promise.resolve();
    },
  },
  launchCommand: launch,
  MenuBarExtra: {},
  OAuth: {},
  open: () => Promise.resolve(),
  openExtensionPreferences: openSettings,
  showToast: toast,
  Toast: { Style: { Failure: "failure", Success: "success" } },
  useNavigation: () => ({ pop }),
  Widget: {
    Charts: Object.assign(container, { Item: container }),
    EmptyState: container,
  },
}));
