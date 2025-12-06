"use client";

import { useState, useEffect, useRef } from 'react';
import { createClient } from '@/lib/supabase-browser';
import { Message, Conversation } from '@/lib/types';
import { PaperAirplaneIcon, PlusIcon, ChatBubbleLeftIcon, Bars3Icon, ArrowRightOnRectangleIcon } from '@heroicons/react/24/outline';
import { format } from 'date-fns';
import { User } from '@supabase/supabase-js';
import { useRouter } from 'next/navigation';

export default function ChatPage() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<number | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const supabase = createClient();
  const router = useRouter();

  // Get current user
  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      setUser(user);
    });
  }, [supabase.auth]);

  // Fetch conversations when user is available
  useEffect(() => {
    if (user) {
      fetchConversations();
    }
  }, [user]);

  // Fetch messages when conversation changes
  useEffect(() => {
    if (activeConversationId) {
      fetchMessages(activeConversationId);
      subscribeToMessages(activeConversationId);
    }
  }, [activeConversationId]);

  // Scroll to bottom when messages change
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    router.push('/login');
    router.refresh();
  };

  const fetchConversations = async () => {
    const { data } = await supabase
      .from('conversations')
      .select('*')
      .order('started_at', { ascending: false });
    setConversations(data || []);
    if (data && data.length > 0 && !activeConversationId) {
      setActiveConversationId(data[0].conversation_id);
    }
  };

  const fetchMessages = async (conversationId: number) => {
    const { data } = await supabase
      .from('messages')
      .select('*')
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: true });
    setMessages(data || []);
  };

  const subscribeToMessages = (conversationId: number) => {
    const channel = supabase
      .channel(`messages:${conversationId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'messages',
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          setMessages((prev) => [...prev, payload.new as Message]);
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  };

  const createNewConversation = async () => {
    const { data, error } = await supabase
      .from('conversations')
      .insert({
        user_id: 7, // Default user for demo
        session_id: `session_${Date.now()}`,
        channel: 'web',
        is_active: true,
      })
      .select()
      .single();

    if (data) {
      setConversations((prev) => [data, ...prev]);
      setActiveConversationId(data.conversation_id);
      setMessages([]);
    }
  };

  const sendMessage = async () => {
    if (!input.trim() || isLoading) return;

    const userMessage = input;
    setInput('');
    setIsLoading(true);

    // Optimistic update for user message
    const tempUserMessage: Message = {
      message_id: Date.now(),
      conversation_id: activeConversationId!,
      sender_type: 'user',
      message_text: userMessage,
      intent_id: null,
      confidence_score: null,
      response_time_ms: null,
      created_at: new Date().toISOString(),
      is_flagged: false,
      metadata: null,
    };
    setMessages((prev) => [...prev, tempUserMessage]);

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: userMessage,
          conversationId: activeConversationId,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Failed to send message');
      }

      // Add bot response (real-time subscription will also catch this)
      const botMessage: Message = {
        message_id: Date.now() + 1,
        conversation_id: activeConversationId!,
        sender_type: 'bot',
        message_text: data.response,
        intent_id: null,
        confidence_score: null,
        response_time_ms: null,
        created_at: new Date().toISOString(),
        is_flagged: false,
        metadata: null,
      };
      setMessages((prev) => [...prev, botMessage]);
    } catch (error) {
      console.error('Error sending message:', error);
      // Add error message
      const errorMessage: Message = {
        message_id: Date.now() + 1,
        conversation_id: activeConversationId!,
        sender_type: 'bot',
        message_text: 'Sorry, I encountered an error. Please try again.',
        intent_id: null,
        confidence_score: null,
        response_time_ms: null,
        created_at: new Date().toISOString(),
        is_flagged: false,
        metadata: null,
      };
      setMessages((prev) => [...prev, errorMessage]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  return (
    <div className="flex h-screen bg-gray-100">
      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-72 bg-gray-900 text-gray-100 transform transition-transform duration-300 ${isSidebarOpen ? 'translate-x-0' : '-translate-x-full'
          } md:relative md:translate-x-0 flex flex-col`}
      >
        <div className="p-4">
          <button
            onClick={createNewConversation}
            className="flex items-center gap-2 w-full px-4 py-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg transition-colors"
          >
            <PlusIcon className="w-5 h-5" />
            <span className="font-medium text-sm">New Chat</span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-2 py-2 space-y-1">
          <div className="px-2 py-1 text-xs font-semibold text-gray-500 uppercase">Recent</div>
          {conversations.map((conv) => (
            <button
              key={conv.conversation_id}
              onClick={() => {
                setActiveConversationId(conv.conversation_id);
                setIsSidebarOpen(false);
              }}
              className={`flex items-center gap-3 w-full px-3 py-3 rounded-lg text-left transition-colors ${activeConversationId === conv.conversation_id
                ? 'bg-gray-800 text-white'
                : 'text-gray-400 hover:bg-gray-800/50'
                }`}
            >
              <ChatBubbleLeftIcon className="w-5 h-5 shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium truncate">
                  {conv.conversation_summary || 'New Conversation'}
                </p>
                <p className="text-xs text-gray-500 truncate">
                  {format(new Date(conv.started_at), 'MMM d, HH:mm')}
                </p>
              </div>
            </button>
          ))}
        </div>

        {/* User section at bottom */}
        <div className="p-4 border-t border-gray-800">
          <div className="flex items-center justify-between">
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-white truncate">
                {user?.email || 'Guest'}
              </p>
            </div>
            <button
              onClick={handleSignOut}
              className="p-2 text-gray-400 hover:text-white hover:bg-gray-800 rounded-lg transition-colors"
              title="Sign out"
            >
              <ArrowRightOnRectangleIcon className="w-5 h-5" />
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile overlay */}
      {isSidebarOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-30 md:hidden"
          onClick={() => setIsSidebarOpen(false)}
        />
      )}

      {/* Main Chat Area */}
      <div className="flex-1 flex flex-col h-full">
        {/* Header */}
        <header className="h-16 bg-white border-b border-gray-200 flex items-center px-4 shrink-0">
          <button
            onClick={() => setIsSidebarOpen(!isSidebarOpen)}
            className="md:hidden p-2 -ml-2 mr-2 text-gray-600"
          >
            <Bars3Icon className="w-6 h-6" />
          </button>
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-full bg-indigo-600 flex items-center justify-center text-white font-bold text-sm">
              AI
            </div>
            <div>
              <h3 className="font-semibold text-sm text-gray-800">ITC Academic Assistant</h3>
              <p className="text-xs text-green-600 font-medium">Online</p>
            </div>
          </div>
        </header>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto p-4 md:p-6 bg-gray-50">
          <div className="max-w-3xl mx-auto space-y-4">
            {messages.length === 0 && (
              <div className="text-center py-12">
                <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-indigo-100 flex items-center justify-center">
                  <span className="text-2xl">🎓</span>
                </div>
                <h2 className="text-xl font-bold text-gray-800 mb-2">
                  Welcome to ITC Academic Assistant
                </h2>
                <p className="text-gray-500 max-w-md mx-auto">
                  Ask me about students, instructors, schedules, subjects, or rooms!
                </p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  {['How many students?', 'Who teaches Database?', "What's the schedule for TP-A?"].map((q) => (
                    <button
                      key={q}
                      onClick={() => setInput(q)}
                      className="px-3 py-1.5 text-sm bg-white border border-gray-200 rounded-full hover:bg-gray-50"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((msg) => (
              <div
                key={msg.message_id}
                className={`flex ${msg.sender_type === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[75%] rounded-2xl px-4 py-3 ${msg.sender_type === 'user'
                    ? 'bg-indigo-600 text-white rounded-br-none'
                    : 'bg-white text-gray-800 border border-gray-100 rounded-bl-none shadow-sm'
                    }`}
                >
                  <p className="text-sm whitespace-pre-wrap">{msg.message_text}</p>
                  <p className={`text-[10px] mt-1 ${msg.sender_type === 'user' ? 'text-indigo-200' : 'text-gray-400'}`}>
                    {format(new Date(msg.created_at), 'HH:mm')}
                  </p>
                </div>
              </div>
            ))}

            {isLoading && (
              <div className="flex justify-start">
                <div className="bg-white border border-gray-100 rounded-2xl rounded-bl-none px-4 py-3 shadow-sm">
                  <div className="flex gap-1">
                    <div className="w-2 h-2 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: '0ms' }} />
                    <div className="w-2 h-2 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: '150ms' }} />
                    <div className="w-2 h-2 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: '300ms' }} />
                  </div>
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>
        </div>

        {/* Input */}
        <div className="p-4 bg-white border-t border-gray-100">
          <div className="max-w-3xl mx-auto flex gap-2">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Ask about students, schedules, instructors..."
              className="flex-1 px-4 py-3 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
              disabled={isLoading || !activeConversationId}
            />
            <button
              onClick={sendMessage}
              disabled={!input.trim() || isLoading || !activeConversationId}
              className="p-3 bg-indigo-600 text-white rounded-xl hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              <PaperAirplaneIcon className="w-5 h-5" />
            </button>
          </div>
          <p className="text-center text-xs text-gray-400 mt-2">
            AI can make mistakes. Verify important information.
          </p>
        </div>
      </div>
    </div>
  );
}
