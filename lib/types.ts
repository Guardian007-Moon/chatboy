export interface Conversation {
    conversation_id: number;
    user_id: number;
    session_id: string;
    channel: string;
    started_at: string;
    ended_at: string | null;
    is_active: boolean;
    conversation_summary: string | null;
    sentiment_score: number | null;
}

export interface Message {
    message_id: number;
    conversation_id: number;
    sender_type: 'user' | 'bot' | 'system';
    message_text: string;
    intent_id: number | null;
    confidence_score: number | null;
    response_time_ms: number | null;
    created_at: string;
    is_flagged: boolean;
    metadata: Record<string, unknown> | null;
}

export interface ChatbotUser {
    user_id: number;
    username: string;
    display_name: string | null;
    email: string;
    user_type: 'employee' | 'external' | 'admin';
    is_active: boolean;
}
