import { createClient } from '@supabase/supabase-js';
import { NextRequest, NextResponse } from 'next/server';

const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY!;

// Database schema context for AI
const SCHEMA_CONTEXT = `
You are an AI assistant for an academic institution (ITC - Institute of Technology of Cambodia).
You help users query academic data. Here's the database schema:

TABLES:
1. students (student_id VARCHAR PK, first_name, middle_name, last_name, gender, group_name, semester, year, academic_year, email)
2. instructors (instructor_id VARCHAR PK, department_id, instructor_name, gender, email)
3. subjects (subject_id SERIAL PK, subject_name, year, semester, total_teaching_hours)
4. departments (department_id VARCHAR PK, department_name)
5. rooms (room_id VARCHAR PK, room_type, floor, capacity)
6. schedules (schedule_id SERIAL PK, department_id, room_id, subject_id, instructor_id, group_name, academic_year, start_date, end_date, start_time TIME, end_time TIME, day_of_week VARCHAR, is_recurring, schedule_type)

IMPORTANT NOTES:
- day_of_week values are: 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday' (case-sensitive)
- schedule_type values are: 'TD', 'Course', 'Exam', 'Lab'
- Use single quotes for string values in SQL
- Always use proper JOINs when combining tables

RELATIONSHIPS:
- schedules.instructor_id → instructors.instructor_id
- schedules.subject_id → subjects.subject_id
- schedules.room_id → rooms.room_id
- schedules.department_id → departments.department_id
- instructors.department_id → departments.department_id

When users ask questions, generate a valid PostgreSQL query to answer them.
Respond ONLY with JSON in this format:
{
  "sql": "SELECT ... FROM ... WHERE ...",
  "explanation": "Brief description of what the query does"
}

If the question cannot be answered with the database, respond with:
{
  "sql": null,
  "answer": "Your friendly response here"
}
`;

async function callOpenRouter(messages: { role: string; content: string }[]) {
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
            'Content-Type': 'application/json',
            'HTTP-Referer': 'http://localhost:3000',
            'X-Title': 'ITC Academic Chatbot',
        },
        body: JSON.stringify({
            model: 'google/gemini-2.0-flash-001',
            messages,
        }),
    });

    if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error?.message || 'OpenRouter API error');
    }

    const data = await response.json();
    return data.choices[0].message.content;
}

export async function POST(request: NextRequest) {
    try {
        const { message, conversationId } = await request.json();

        if (!message) {
            return NextResponse.json({ error: 'Message is required' }, { status: 400 });
        }

        // Step 1: Use AI to generate SQL query
        const sqlResponse = await callOpenRouter([
            { role: 'system', content: SCHEMA_CONTEXT },
            { role: 'user', content: message },
        ]);

        let parsedSqlResponse;
        try {
            const jsonMatch = sqlResponse.match(/\{[\s\S]*\}/);
            if (jsonMatch) {
                parsedSqlResponse = JSON.parse(jsonMatch[0]);
            } else {
                throw new Error('No JSON found');
            }
        } catch {
            parsedSqlResponse = { sql: null, answer: "I couldn't understand that. Could you rephrase?" };
        }

        let queryResults = null;
        let botResponse = '';

        if (parsedSqlResponse.sql) {
            // Step 2: Execute SQL query on Supabase using raw SQL
            try {
                // For simple queries, we can use the REST API directly
                // For complex queries, we'd need an RPC function
                const { data, error } = await supabase.rpc('execute_raw_sql', {
                    sql_query: parsedSqlResponse.sql
                });

                if (error) {
                    console.error('Supabase RPC error:', error);
                    queryResults = { error: error.message };
                } else {
                    queryResults = data;
                }
            } catch (dbError) {
                console.error('Database error:', dbError);
                queryResults = { error: 'Database query failed' };
            }

            // Step 3: Generate natural response with results
            const responseContent = await callOpenRouter([
                {
                    role: 'system',
                    content: 'You are a friendly academic assistant. Given the query results, provide a natural, helpful response. Be concise but informative.',
                },
                {
                    role: 'user',
                    content: `User question: "${message}"\nSQL: ${parsedSqlResponse.sql}\nResults: ${JSON.stringify(queryResults, null, 2)}\n\nGenerate a natural response:`,
                },
            ]);
            botResponse = responseContent;
        } else {
            botResponse = parsedSqlResponse.answer || "I'm not sure how to help with that. Try asking about students, instructors, schedules, or subjects!";
        }

        // Step 4: Save messages to database if conversationId provided
        if (conversationId) {
            await supabase.from('messages').insert({
                conversation_id: conversationId,
                sender_type: 'user',
                message_text: message,
            });

            await supabase.from('messages').insert({
                conversation_id: conversationId,
                sender_type: 'bot',
                message_text: botResponse,
            });
        }

        return NextResponse.json({
            response: botResponse,
            sql: parsedSqlResponse.sql,
            results: queryResults,
        });
    } catch (error) {
        console.error('Chat API error:', error);
        return NextResponse.json(
            { error: error instanceof Error ? error.message : 'Failed to process message' },
            { status: 500 }
        );
    }
}
