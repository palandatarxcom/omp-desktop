import { Composer } from "./Composer";
import { MessageList } from "./MessageList";

export function ChatPane() {
	return (
		<section className="chat-pane" aria-label="Agent chat">
			<MessageList />
			<Composer />
		</section>
	);
}
