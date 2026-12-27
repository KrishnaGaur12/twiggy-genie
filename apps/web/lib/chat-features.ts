export type ChatMessage = {
    role: 'user' | 'assistant';
    content: string;
    id?: string;
};
export type TrackingOrder = {
    order_id: string;
    status: string;
    events?: {
        status: string;
        at: string;
    }[];
};
const labels: Record<string, string> = {
    PLACED: 'Your simulated order has been placed.', ACCEPTED: 'The restaurant accepted your simulated order.',
    PREPARING: 'Your simulated order is being prepared.', OUT_FOR_DELIVERY: 'Your simulated order is out for delivery.',
    DELIVERED: 'Your simulated order has been delivered.', CANCELLED: 'Your simulated order was cancelled.'
};
export function trackingMessages(order: TrackingOrder, seen: Set<string>): ChatMessage[] {
    const events = order.events?.length ? order.events : [{ status: order.status, at: '' }];
    return events.flatMap(event => {
        const id = `tracking:${order.order_id}:${event.status}`;
        if (!labels[event.status] || seen.has(id))
            return [];
        seen.add(id);
        return [{ id, role: 'assistant' as const, content: labels[event.status] }];
    });
}
export function appendReply(messages: ChatMessage[], id: string, text: string): ChatMessage[] {
    return messages.map(message => message.id === id ? { ...message, content: message.content + text } : message);
}
export function spokenText(text: string) {
    return text.replace(/https?:\/\/\S+/g, '').replace(/[*#_`]/g, '').replace(/₹/g, ' rupees ').replace(/\s+/g, ' ').trim().slice(0, 1800);
}
export function speakReply(text: string) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined')
        return false;
    const clean = spokenText(text);
    if (!clean)
        return false;
    try {
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(clean);
        utterance.lang = /[\u0900-\u097f]/.test(clean) ? 'hi-IN' : 'en-IN';
        utterance.rate = 1;
        window.speechSynthesis.speak(utterance);
        return true;
    }
    catch {
        return false;
    }
}
