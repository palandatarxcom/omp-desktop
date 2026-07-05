import { keymap } from "@codemirror/view";

export function saveKeymap(onSave: () => void) {
	return keymap.of([
		{
			key: "Mod-s",
			preventDefault: true,
			run: () => {
				onSave();
				return true;
			},
		},
	]);
}
