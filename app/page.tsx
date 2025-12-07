"use client";

import { useState, useEffect, useRef, useCallback } from 'react';
import { createClient } from '@/lib/supabase-browser';
import { Message, Conversation } from '@/lib/types';
import { PaperAirplaneIcon, PlusIcon, ChatBubbleLeftIcon, Bars3Icon, ArrowRightOnRectangleIcon, TrashIcon } from '@heroicons/react/24/outline';
import { format } from 'date-fns';
import { User } from '@supabase/supabase-js';
import { useRouter } from 'next/navigation';

// Create supabase client once outside component
const supabase = createClient();

export default function ChatPage() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<number | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const router = useRouter();

  // Get current user once on mount
  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      setUser(user);
    });
  }, []);

  // Ensure chatbot_user record exists for authenticated user
  const ensureChatbotUser = useCallback(async (authUser: User) => {
    if (!authUser) return null;

    // Check if chatbot_user already exists
    const { data: existingUser } = await supabase
      .from('chatbot_users')
      .select('user_id')
      .eq('auth_user_id', authUser.id)
      .single();

    if (existingUser) {
      return existingUser.user_id;
    }

    // Create new chatbot_user record
    const { data: newUser, error } = await supabase
      .from('chatbot_users')
      .insert({
        username: authUser.email?.split('@')[0] || 'user',
        email: authUser.email || '',
        display_name: authUser.user_metadata?.full_name || authUser.email?.split('@')[0] || 'User',
        user_type: 'employee',
        is_active: true,
        auth_user_id: authUser.id,
      })
      .select('user_id')
      .single();

    if (error) {
      console.error('Error creating chatbot user:', error);
      return null;
    }

    return newUser?.user_id;
  }, []);

  // Fetch conversations when user is set
  const loadConversations = useCallback(async () => {
    if (!user) return;

    const { data, error } = await supabase
      .from('conversations')
      .select('*')
      .eq('auth_user_id', user.id)
      .order('started_at', { ascending: false });

    if (!error && data) {
      setConversations(data);
      // Only set active if we don't have one
      if (data.length > 0 && activeConversationId === null) {
        setActiveConversationId(data[0].conversation_id);
      }
    }
  }, [user, activeConversationId]);

  useEffect(() => {
    if (user) {
      loadConversations();
    }
  }, [user, loadConversations]);

  // Fetch messages when conversation changes
  useEffect(() => {
    if (!activeConversationId) {
      setMessages([]);
      return;
    }

    const loadMessages = async () => {
      try {
        const { data, error } = await supabase
          .from('messages')
          .select('*')
          .eq('conversation_id', activeConversationId)
          .order('created_at', { ascending: true });

        if (error) {
          console.error('Error loading messages:', error);
          setMessages([]);
        } else {
          console.log('Loaded messages for conversation', activeConversationId, ':', data);
          setMessages(data || []);
        }
      } catch (err) {
        console.error('Exception loading messages:', err);
        setMessages([]);
      }
    };

    loadMessages();

    // Subscribe to new messages
    const channel = supabase
      .channel(`messages:${activeConversationId}`)
      .on('postgres_changes', {
        event: 'INSERT',
        schema: 'public',
        table: 'messages',
        filter: `conversation_id=eq.${activeConversationId}`,
      }, (payload) => {
        setMessages((prev) => {
          // Avoid duplicates
          if (prev.some(m => m.message_id === (payload.new as Message).message_id)) {
            return prev;
          }
          return [...prev, payload.new as Message];
        });
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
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

  const createNewConversation = async () => {
    if (!user) return;

    // Ensure chatbot_user record exists
    const userId = await ensureChatbotUser(user);
    if (!userId) {
      console.error('Failed to create/get chatbot user');
      return;
    }

    const { data, error } = await supabase
      .from('conversations')
      .insert({
        user_id: userId,
        auth_user_id: user.id,
        session_id: `session_${Date.now()}`,
        channel: 'web',
        is_active: true,
        conversation_summary: 'New Chat',
      })
      .select()
      .single();

    if (!error && data) {
      // Add to beginning of list
      setConversations(prev => [data, ...prev]);
      setActiveConversationId(data.conversation_id);
      setMessages([]);
    } else {
      console.error('Error creating conversation:', error);
    }
  };

  const deleteConversation = async (conversationId: number, e: React.MouseEvent) => {
    e.stopPropagation();

    if (!confirm('Delete this conversation?')) return;

    // Delete messages first
    await supabase.from('messages').delete().eq('conversation_id', conversationId);
    // Delete conversation
    await supabase.from('conversations').delete().eq('conversation_id', conversationId);

    // Update local state
    setConversations(prev => prev.filter(c => c.conversation_id !== conversationId));
    if (activeConversationId === conversationId) {
      setActiveConversationId(null);
      setMessages([]);
    }
  };

  // Update conversation title based on first message
  const updateConversationTitle = async (conversationId: number, firstMessage: string) => {
    // Take first 50 chars of the message as title
    const title = firstMessage.length > 50 ? firstMessage.substring(0, 50) + '...' : firstMessage;

    await supabase
      .from('conversations')
      .update({ conversation_summary: title })
      .eq('conversation_id', conversationId);

    // Update local state
    setConversations(prev => prev.map(c =>
      c.conversation_id === conversationId
        ? { ...c, conversation_summary: title }
        : c
    ));
  };

  const sendMessage = async () => {
    if (!input.trim() || isLoading || !activeConversationId) return;

    const userMessage = input;
    setInput('');
    setIsLoading(true);

    // Check if this is the first message (for auto-naming)
    const isFirstMessage = messages.length === 0;

    // Optimistic update
    const tempUserMessage: Message = {
      message_id: Date.now(),
      conversation_id: activeConversationId,
      sender_type: 'user',
      message_text: userMessage,
      intent_id: null,
      confidence_score: null,
      response_time_ms: null,
      created_at: new Date().toISOString(),
      is_flagged: false,
      metadata: null,
    };
    setMessages(prev => [...prev, tempUserMessage]);

    // Update conversation title with first message
    if (isFirstMessage) {
      updateConversationTitle(activeConversationId, userMessage);
    }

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

      const botMessage: Message = {
        message_id: Date.now() + 1,
        conversation_id: activeConversationId,
        sender_type: 'bot',
        message_text: data.response,
        intent_id: null,
        confidence_score: null,
        response_time_ms: null,
        created_at: new Date().toISOString(),
        is_flagged: false,
        metadata: null,
      };
      setMessages(prev => [...prev, botMessage]);
    } catch (error) {
      console.error('Error:', error);
      const errorMessage: Message = {
        message_id: Date.now() + 1,
        conversation_id: activeConversationId,
        sender_type: 'bot',
        message_text: 'Sorry, I encountered an error. Please try again.',
        intent_id: null,
        confidence_score: null,
        response_time_ms: null,
        created_at: new Date().toISOString(),
        is_flagged: false,
        metadata: null,
      };
      setMessages(prev => [...prev, errorMessage]);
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

  const selectConversation = (conversationId: number) => {
    setActiveConversationId(conversationId);
    setIsSidebarOpen(false);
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
            <div
              key={conv.conversation_id}
              className={`group flex items-center gap-2 w-full px-3 py-3 rounded-lg text-left transition-colors cursor-pointer ${activeConversationId === conv.conversation_id
                ? 'bg-gray-800 text-white'
                : 'text-gray-400 hover:bg-gray-800/50'
                }`}
              onClick={() => selectConversation(conv.conversation_id)}
            >
              <ChatBubbleLeftIcon className="w-5 h-5 shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium truncate">
                  {conv.conversation_summary || 'New Chat'}
                </p>
                <p className="text-xs text-gray-500 truncate">
                  {format(new Date(conv.started_at), 'MMM d, HH:mm')}
                </p>
              </div>
              <button
                onClick={(e) => deleteConversation(conv.conversation_id, e)}
                className="p-1.5 text-gray-500 hover:text-red-400 hover:bg-gray-700 rounded opacity-0 group-hover:opacity-100 transition-all"
                title="Delete"
              >
                <TrashIcon className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>

        {/* User section */}
        <div className="p-4 border-t border-gray-800">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium text-white truncate flex-1">
              {user?.email || 'Guest'}
            </p>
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
