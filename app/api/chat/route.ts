import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase-server';

const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY!;

// Database schema context for AI
const SCHEMA_CONTEXT = `
You are an AI assistant for an academic institution (ITC - Institute of Technology of Cambodia).
You help users query academic data. Here's the database schema:

TABLES:
1. Department (ID SERIAL PK, Name VARCHAR)
2. Instructors (ID SERIAL PK, Department_ID INT, Name VARCHAR, Gender VARCHAR, Email VARCHAR UNIQUE)
3. Subject (ID SERIAL PK, Name VARCHAR, Year INT, Semester INT, Description TEXT, Total_teaching_duration INT)
4. Groups (ID SERIAL PK, Name VARCHAR UNIQUE)
5. Student (ID SERIAL PK, Student_Name VARCHAR, Gender VARCHAR, Email VARCHAR UNIQUE)
6. Student_enrollment (ID SERIAL PK, Student_ID INT, Group_ID INT, Academic_Year VARCHAR, Year INT, Semester INT)
7. Subject_offering (ID SERIAL PK, Subject_ID INT, Instructor_ID INT, Academic_Year VARCHAR, Year INT, Semester INT)
8. Room (ID SERIAL PK, Capacity INT)
9. Schedule (ID SERIAL PK, Offering_ID INT, Room_ID INT, Type_of_class VARCHAR, Day_of_week VARCHAR, Start_time TIME, End_time TIME)
10. Group_schedule (ID SERIAL PK, Group_ID INT, Schedule_ID INT)
11. Subject_scores (ID SERIAL PK, Student_ID INT, Offering_ID INT, Score DECIMAL)
12. Resources (ID SERIAL PK, Subject_ID INT, Title VARCHAR, Type_of_document VARCHAR, File_path VARCHAR)
13. Event (ID SERIAL PK, Room_ID INT, Date DATE, Start_time TIME, End_time TIME, Type VARCHAR, Description TEXT)

IMPORTANT NOTES:
- Semester values: 1 or 2
- Type_of_class in Schedule: 'Course', 'TD', 'Lab', 'Exam'
- Type in Event: 'Exam', 'Workshop', 'Conference', etc.
- Day_of_week values: 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'
- Use single quotes for string values in SQL
- Always use proper JOINs when combining tables
- To find FREE rooms on a specific day: SELECT rooms that are NOT in Schedule for that day_of_week

RELATIONSHIPS:
- Instructors.Department_ID → Department.ID
- Student_enrollment.Student_ID → Student.ID
- Student_enrollment.Group_ID → Groups.ID
- Subject_offering.Subject_ID → Subject.ID
- Subject_offering.Instructor_ID → Instructors.ID
- Schedule.Offering_ID → Subject_offering.ID
- Schedule.Room_ID → Room.ID
- Group_schedule.Group_ID → Groups.ID
- Group_schedule.Schedule_ID → Schedule.ID
- Subject_scores.Student_ID → Student.ID
- Subject_scores.Offering_ID → Subject_offering.ID
- Resources.Subject_ID → Subject.ID
- Event.Room_ID → Room.ID (nullable)

EXAMPLE QUERIES:
- Free rooms on Monday: SELECT r.ID, r.Capacity FROM Room r WHERE r.ID NOT IN (SELECT s.Room_ID FROM Schedule s WHERE s.Day_of_week = 'Monday')
- Events on specific date: SELECT * FROM Event WHERE Date = '2025-01-15'
- Student schedule: SELECT * FROM Schedule s JOIN Group_schedule gs ON s.ID = gs.Schedule_ID WHERE gs.Group_ID = (SELECT Group_ID FROM Student_enrollment WHERE Student_ID = ?)
- Student scores with subject names: SELECT st.Student_Name, sub.Name as subject_name, s.Score, so.Academic_Year, so.Semester FROM Subject_scores s JOIN Student st ON s.Student_ID = st.ID JOIN Subject_offering so ON s.Offering_ID = so.ID JOIN Subject sub ON so.Subject_ID = sub.ID WHERE st.Student_Name = 'LYVENG CHHAY'
- Instructor subjects: SELECT i.Name as instructor_name, sub.Name as subject_name, so.Academic_Year FROM Instructors i JOIN Subject_offering so ON i.ID = so.Instructor_ID JOIN Subject sub ON so.Subject_ID = sub.ID WHERE i.Name = 'John Doe'
- Complete schedule with details: SELECT s.Day_of_week, s.Start_time, s.End_time, sub.Name as subject, i.Name as instructor, r.ID as room_id, g.Name as group_name FROM Schedule s JOIN Subject_offering so ON s.Offering_ID = so.ID JOIN Subject sub ON so.Subject_ID = sub.ID JOIN Instructors i ON so.Instructor_ID = i.ID JOIN Room r ON s.Room_ID = r.ID JOIN Group_schedule gs ON s.ID = gs.Schedule_ID JOIN Groups g ON gs.Group_ID = g.ID
- Student enrollment details: SELECT st.Student_Name, g.Name as group_name, se.Academic_Year, se.Year, se.Semester FROM Student st JOIN Student_enrollment se ON st.ID = se.Student_ID JOIN Groups g ON se.Group_ID = g.ID WHERE st.Student_Name = 'LYVENG CHHAY'
- Events with room info: SELECT e.Date, e.Start_time, e.End_time, e.Type, e.Description, r.Capacity as room_capacity FROM Event e LEFT JOIN Room r ON e.Room_ID = r.ID WHERE e.Date = '2025-01-15'
- Department instructors: SELECT d.Name as department, i.Name as instructor, i.Email FROM Department d JOIN Instructors i ON d.ID = i.Department_ID WHERE d.Name = 'Computer Science'
- Instructor details: SELECT i.Name, i.Email, i.Gender, d.Name as department FROM Instructors i JOIN Department d ON i.Department_ID = d.ID WHERE i.Name = 'John Doe'
- Instructor subjects: SELECT i.Name as instructor, sub.Name as subject_name, sub.Year, sub.Semester, so.Academic_Year FROM Instructors i JOIN Subject_offering so ON i.ID = so.Instructor_ID JOIN Subject sub ON so.Subject_ID = sub.ID WHERE i.Name = 'John Doe'
- Instructor schedule: SELECT i.Name as instructor, s.Day_of_week, s.Start_time, s.End_time, sub.Name as subject, r.ID as room FROM Instructors i JOIN Subject_offering so ON i.ID = so.Instructor_ID JOIN Schedule sch ON so.ID = sch.Offering_ID JOIN Subject sub ON so.Subject_ID = sub.ID JOIN Room r ON sch.Room_ID = r.ID WHERE i.Name = 'John Doe'
- Subject instructors: SELECT sub.Name as subject, i.Name as instructor, i.Email FROM Subject sub JOIN Subject_offering so ON sub.ID = so.Subject_ID JOIN Instructors i ON so.Instructor_ID = i.ID WHERE sub.Name = 'Database Systems'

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
        const supabase = await createClient();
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
            const { error: userMsgError } = await supabase.from('messages').insert({
                conversation_id: conversationId,
                sender_type: 'user',
                message_text: message,
            });
            if (userMsgError) {
                console.error('Error saving user message:', userMsgError);
            }

            const { error: botMsgError } = await supabase.from('messages').insert({
                conversation_id: conversationId,
                sender_type: 'bot',
                message_text: botResponse,
            });
            if (botMsgError) {
                console.error('Error saving bot message:', botMsgError);
            }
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
