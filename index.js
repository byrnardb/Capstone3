import express from 'express';
import bodyParser from 'body-parser';
import pg from "pg";
import axios from 'axios';

const db = new pg.Client({
    user: "postgres",
    host: "localhost",
    database: "school",
    password: "rappy143",
    port: 5432,
});

const app = express();
const port = 3000;

db.connect();

app.set('view engine', 'ejs');

app.use(bodyParser.urlencoded({ extended: true }));
app.use(express.static("public"));

// Helper utility to pause execution (stops 429 errors from aggressive calls)
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

/* ==========================================================================
   Routes
   ========================================================================== */

// 1. Home Route: Fetch shelf data sorted by most recent entry
app.get("/", async (req, res) => {
    try {
        const result = await db.query("SELECT * FROM books ORDER BY id DESC");
        const books = result.rows;
        res.render("index.ejs", { books: books });
    } catch (err) {
        console.error("Database error:", err);
        res.status(500).send("Internal Server Error");
    }
});

// 2. Creation Route: Add new book and grab Open Library cover immediately
app.post("/books", async (req, res) => {
    try {
        const { title, author, genre, status = 'tbr', year_read } = req.body;
 
        let cover_url = null;
        try {
            // Target the lenient Open Library search endpoint
            const searchRes = await axios.get('https://openlibrary.org/search.json', {
                params: {
                    title: title,
                    author: author,
                    limit: 1
                }
            });
            
            const docs = searchRes.data.docs;
            if (docs && docs.length > 0 && docs[0].cover_i) {
                // Compile the secure static cover image endpoint URL
                cover_url = `https://covers.openlibrary.org/b/id/${docs[0].cover_i}-M.jpg`;
            }
        } catch (coverError) {
            console.error("Open Library fetch error during creation:", coverError.message);
        }
 
        // Save everything inside your local PostgreSQL environment
        await db.query(
            `INSERT INTO books (book_title, author_name, genre, status, year_read, cover_url)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [title, author, genre, status, year_read || null, cover_url]
        );
        
        res.redirect("/");
    } catch (err) {
        console.error("Database error:", err);
        res.status(500).send("Internal Server Error");
    }
});

// 3. Client API Route: Fetch a single cover on-demand
app.get('/api/cover', async (req, res) => {
    try {
        const { book_title, author_name } = req.query;
        const response = await axios.get('https://openlibrary.org/search.json', {
            params: { title: book_title, author: author_name, limit: 1 }
        });

        const docs = response.data.docs;
        if (!docs || docs.length === 0 || !docs[0].cover_i) {
            return res.json({ url: null });
        }

        const cover_url = `https://covers.openlibrary.org/b/id/${docs[0].cover_i}-M.jpg`;
        res.json({ url: cover_url });
    } catch (err) {
        console.error("Cover fetch error:", err.message);
        res.status(500).json({ error: 'Failed to fetch cover image' });
    }
});

// 4. Backfill Route: Safely populate old database entries using Open Library
app.get('/backfill-covers', async (req, res) => {
    try {
        const result = await db.query("SELECT * FROM books WHERE cover_url IS NULL");
        console.log(`Found ${result.rows.length} books to backfill.`);

        for (const book of result.rows) {
            try {
                const searchRes = await axios.get('https://openlibrary.org/search.json', {
                    params: { title: book.book_title, author: book.author_name, limit: 1 }
                });

                const docs = searchRes.data.docs;
                if (docs && docs.length > 0 && docs[0].cover_i) {
                    const cover_url = `https://covers.openlibrary.org/b/id/${docs[0].cover_i}-M.jpg`;

                    await db.query(
                        "UPDATE books SET cover_url = $1 WHERE book_title = $2",
                        [cover_url, book.book_title]
                    );
                    console.log(`✅ Updated cover for: ${book.book_title}`);
                }
                await delay(1000);
            } catch (err) {
                console.error(`💥 Failed for ${book.book_title}:`, err.message);
                await delay(2000);
            }
        }
        res.send('Done backfilling via Open Library.');
    } catch (err) {
        res.status(500).send(err.message);
    }
});

// 5. Delete Route: Remove a book from the shelf via its ID primary key
app.post("/books/delete", async (req, res) => {
    try {
        const bookId = req.body.id;

        // Execute standard SQL to delete the book matching this specific ID
        await db.query("DELETE FROM books WHERE id = $1", [bookId]);
        
        console.log(`Deleted book with ID: ${bookId}`);
        res.redirect("/"); 
    } catch (err) {
        console.error("Error deleting book from database:", err);
        res.status(500).send("Internal Server Error");
    }
});

app.listen(port, () => {
    console.log(`Server is running at http://localhost:${port}`);
});