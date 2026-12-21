import type { AppManifest, CapabilityDefinition } from 'homey-lib';

declare const app: AppManifest;

// Check the public types that the schema generator emits for dropdown values.
for (const trigger of app.flow?.triggers ?? []) {
  for (const arg of trigger.args ?? []) {
    if (arg.type !== 'dropdown') {
      continue;
    }

    for (const value of arg.values) {
      const id: string = value.id;
      const title: typeof arg.title = value.title;
      const label: typeof arg.title = value.label;
    }
  }
}
