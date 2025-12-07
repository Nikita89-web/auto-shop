
const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const session = require('express-session');
const bodyParser = require('body-parser');
const path = require('path');
const fs = require('fs');

const app = express();

app.use(bodyParser.urlencoded({ extended: true }));
app.use(bodyParser.json());
app.use(express.static('public'));
app.use(express.static('pages'));
app.use('/images', express.static(path.join(__dirname, 'public/images')));

app.use(session({
    secret: 'my-secret-key-2025',
    resave: false,
    saveUninitialized: false,
    cookie: { maxAge: 24 * 60 * 60 * 1000 }
}));

// === ПОДКЛЮЧЕНИЕ К БАЗЕ ДАННЫХ + СОЗДАНИЕ ВСЕГО НЕОБХОДИМОГО ===
let db;

db = new sqlite3.Database('./database.db', sqlite3.OPEN_READWRITE | sqlite3.OPEN_CREATE, (err) => {
    if (err) {
        console.error("Ошибка подключения к БД:", err);
        process.exit(1);
    }
    console.log("База данных подключена");

    db.serialize(() => {
        // Пользователи
        db.run(`CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE NOT NULL,
            password TEXT NOT NULL
        )`);

        // Товары
        db.run(`CREATE TABLE IF NOT EXISTS parts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            price REAL NOT NULL,
            image TEXT,
            in_stock INTEGER DEFAULT 10
        )`);

        // Корзина
        db.run(`CREATE TABLE IF NOT EXISTS cart (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER,
            part_id INTEGER,
            quantity INTEGER DEFAULT 1
        )`);

        // Заказы (для будущего)
        db.run(`CREATE TABLE IF NOT EXISTS orders (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER,
            total REAL,
            status TEXT DEFAULT 'new',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`);

        db.run(`CREATE TABLE IF NOT EXISTS order_items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            order_id INTEGER,
            part_id INTEGER,
            quantity INTEGER,
            price REAL
        )`);

        // Создаём админа один раз
        db.get("SELECT id FROM users WHERE username = 'admin'", (err, row) => {
            if (!row) {
                db.run("INSERT INTO users (username, password) VALUES ('admin', 'admin123')", () => {
                    console.log("Админ создан: login=admin, пароль=admin123");
                });
            }
        });

        db.get("SELECT COUNT(*) as cnt FROM parts", (err, row) => {
            if (row.cnt === 0 && fs.existsSync('./data/parts.json')) {
                console.log("Загружаем начальные товары из parts.json...");
                const parts = JSON.parse(fs.readFileSync('./data/parts.json'));
                const stmt = db.prepare("INSERT INTO parts (name, price, image, in_stock) VALUES (?, ?, ?, ?)");
                parts.forEach(p => stmt.run(
                    p.name || "Без названия",
                    p.price || 1000,
                    p.image || "https://via.placeholder.com/300x200?text=NO+IMAGE",
                    p.in_stock || 10
                ));
                stmt.finalize(() => console.log(`Загружено ${parts.length} товаров`));
            }
        });
    });
});

app.use((req, res, next) => {
    if (req.session.userId && !req.session.user) {
        db.get('SELECT username FROM users WHERE id = ?', [req.session.userId], (err, row) => {
            if (row) req.session.user = row;
            next();
        });
    } else {
        next();
    }
});


app.get('/api/user', (req, res) => {
    if (req.session.userId) {
        db.get('SELECT username FROM users WHERE id = ?', [req.session.userId], (err, row) => {
            res.json({ loggedIn: true, username: row ? row.username : 'User' });
        });
    } else {
        res.json({ loggedIn: false });
    }
});

app.post('/api/register', (req, res) => {
    const { username, password } = req.body;
    db.run('INSERT INTO users (username, password) VALUES (?, ?)', [username, password], function (err) {
        if (err) return res.json({ success: false, error: 'Такой пользователь уже есть' });
        req.session.userId = this.lastID;
        res.json({ success: true });
    });
});

app.post('/api/login', (req, res) => {
    const { username, password } = req.body;
    db.get('SELECT id FROM users WHERE username = ? AND password = ?', [username, password], (err, row) => {
        if (row) {
            req.session.userId = row.id;
            res.json({ success: true });
        } else {
            res.json({ success: false, error: 'Неверный логин или пароль' });
        }
    });
});

app.get('/api/logout', (req, res) => {
    req.session.destroy();
    res.json({ success: true });
});

app.get('/api/parts', (req, res) => {
    db.all('SELECT * FROM parts', (err, rows) => res.json(rows || []));
});

app.get('/api/cart', (req, res) => {
    if (!req.session.userId) return res.json([]);
    const sql = `SELECT cart.id as cartId, cart.quantity, parts.* 
                 FROM cart JOIN parts ON cart.part_id = parts.id 
                 WHERE cart.user_id = ?`;
    db.all(sql, [req.session.userId], (err, rows) => res.json(rows || []));
});

app.post('/api/cart/add', (req, res) => {
    if (!req.session.userId) return res.json({ success: false });
    const { partId, quantity = 1 } = req.body;
    db.get('SELECT id FROM cart WHERE user_id = ? AND part_id = ?', [req.session.userId, partId], (err, row) => {
        if (row) {
            db.run('UPDATE cart SET quantity = quantity + ? WHERE id = ?', [quantity, row.id]);
        } else {
            db.run('INSERT INTO cart (user_id, part_id, quantity) VALUES (?, ?, ?)', [req.session.userId, partId, quantity]);
        }
        res.json({ success: true });
    });
});

app.post('/api/cart/update', (req, res) => {
    if (!req.session.userId) return res.json({ success: false });
    const { cartId, action } = req.body;
    if (action === 'delete') {
        db.run('DELETE FROM cart WHERE id = ?', [cartId]);
    } else {
        const change = action === 'plus' ? 1 : -1;
        db.run('UPDATE cart SET quantity = quantity + ? WHERE id = ?', [change, cartId]);
    }
    res.json({ success: true });
});

app.get('/api/admin/stats', (req, res) => {
    if (req.session.user?.username !== 'admin') return res.json({ count: 0, revenue: 0 });
    db.get('SELECT COUNT(*) as count, COALESCE(SUM(total),0) as revenue FROM orders', (err, row) => {
        res.json({ count: row.count, revenue: Math.round(row.revenue) });
    });
});

app.get('/api/admin/users', (req, res) => {
    if (req.session.user?.username !== 'admin') return res.json(0);
    db.get('SELECT COUNT(*) as count FROM users', (err, row) => res.json(row.count));
});

app.post('/api/admin/part', (req, res) => {
    if (req.session.user?.username !== 'admin') return res.json({ error: 'denied' });
    const { name, price, image, in_stock } = req.body;
    db.run('INSERT INTO parts (name, price, image, in_stock) VALUES (?, ?, ?, ?)',
        [name, price, image, in_stock || 10], () => res.json({ success: true }));
});

app.delete('/api/admin/part/:id', (req, res) => {
    if (req.session.user?.username !== 'admin') return res.json({ error: 'denied' });
    db.run('DELETE FROM parts WHERE id = ?', [req.params.id]);
    res.json({ success: true });
});


app.use((req, res) => {
    let file = req.path;
    if (file === '/' || !file) file = '/index.html';
    if (!file.endsWith('.html') && !file.includes('.')) file += '.html';

    const fullPath = path.join(__dirname, 'pages', file);
    if (fs.existsSync(fullPath)) {
        return res.sendFile(fullPath);
    }
    res.status(404).send('<h1>404 — Страница не найдена</h1>');
});


app.post('/api/cart/checkout', (req, res) => {
    if (!req.session.userId) return res.json({ success: false });

    const sql = `SELECT cart.quantity, parts.* FROM cart JOIN parts ON cart.part_id = parts.id WHERE cart.user_id = ?`;
    db.all(sql, [req.session.userId], (err, items) => {
        if (err || items.length === 0) return res.json({ success: false });

        const total = items.reduce((sum, item) => sum + item.price * item.quantity, 0);

        db.run('INSERT INTO orders (user_id, total) VALUES (?, ?)', [req.session.userId, total], function(err) {
            if (err) return res.json({ success: false });
            const orderId = this.lastID;

            const stmt = db.prepare('INSERT INTO order_items (order_id, part_id, quantity, price) VALUES (?, ?, ?, ?)');
            items.forEach(item => {
                stmt.run(orderId, item.part_id, item.quantity, item.price);
            });
            stmt.finalize();

            db.run('DELETE FROM cart WHERE user_id = ?', [req.session.userId]);

            res.json({ success: true, orderId });
        });
    });
});



app.listen(3000, () => {
    console.log('Сервер запущен: http://localhost:3000');
    console.log('Регистрация: http://localhost:3000/register.html');
    console.log('Админ: login=admin, пароль=admin123 → http://localhost:3000/admin.html');
});