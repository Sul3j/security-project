// ── MARKDOWN RENDERER ──────────────────────────────────────────────────────

function esc(s) {
    return s
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

// Inline formatting: code, bold, italic, links
function inline(s) {
    var codes = [];
    // Protect inline code first
    s = s.replace(/`([^`]+)`/g, function(_, c) {
        codes.push('<code>' + esc(c) + '</code>');
        return '\x00C' + (codes.length - 1) + '\x00';
    });
    s = s.replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>');
    s = s.replace(/\*\*(.+?)\*\*/g,      '<strong>$1</strong>');
    s = s.replace(/\*([^*\n]+?)\*/g,      '<em>$1</em>');
    s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank">$1</a>');
    // Restore inline code
    s = s.replace(/\x00C(\d+)\x00/g, function(_, i) { return codes[+i]; });
    return s;
}

function tableRow(line, tag) {
    var cells = line.split('|').filter(function(_, i, a) {
        return i > 0 && i < a.length - 1;
    });
    return '<tr>' + cells.map(function(c) {
        return '<' + tag + '>' + inline(c.trim()) + '</' + tag + '>';
    }).join('') + '</tr>';
}

function renderList(lines) {
    var isOrdered = /^\d+\.\s/.test(lines[0]);
    var tag = isOrdered ? 'ol' : 'ul';
    var items = lines.map(function(l) {
        var text = l.replace(/^[-*]\s+/, '').replace(/^\d+\.\s+/, '');
        if (/^\[x\]\s/i.test(text))
            return '<li><span class="task-done">&#9745;</span> ' + inline(text.slice(4)) + '</li>';
        if (/^\[ \]\s/.test(text))
            return '<li><span class="task-todo">&#9744;</span> ' + inline(text.slice(4)) + '</li>';
        return '<li>' + inline(text) + '</li>';
    });
    return '<' + tag + '>' + items.join('') + '</' + tag + '>';
}

function renderMd(src) {
    // 1. Extract and protect fenced code blocks
    var codeBlocks = [];
    src = src.replace(/```(\w*)\n([\s\S]*?)```/gm, function(_, lang, code) {
        var i = codeBlocks.length;
        var header = lang
            ? '<div class="code-header"><span class="code-lang lang-' + lang + '">' + lang + '</span></div>'
            : '';
        codeBlocks.push(
            '<pre>' + header + '<code>' + esc(code.trimEnd()) + '</code></pre>'
        );
        return '\x00BLOCK' + i + '\x00';
    });

    // 2. Split into blocks by blank lines
    var parts = src.split(/\n{2,}/);

    var html = parts.map(function(part) {
        part = part.trim();
        if (!part) return '';

        // Restore code block
        var bm = part.match(/^\x00BLOCK(\d+)\x00$/);
        if (bm) return codeBlocks[+bm[1]];

        var lines = part.split('\n');
        var first = lines[0];

        // Heading
        var hm = first.match(/^(#{1,4})\s+(.+)/);
        if (hm) {
            var lvl = hm[1].length;
            return '<h' + lvl + '>' + inline(hm[2]) + '</h' + lvl + '>';
        }

        // Horizontal rule
        if (/^---+$/.test(first)) return '<hr>';

        // Blockquote
        if (/^&gt;|^> /.test(first)) {
            var inner = lines.map(function(l) {
                return l.replace(/^(&gt;|>) ?/, '');
            }).join('\n');
            return '<blockquote>' + renderMd(inner) + '</blockquote>';
        }

        // Table: first line has |, second line is separator (---)
        if (first.includes('|') && lines.length >= 2 && /^[\|\s\-:]+$/.test(lines[1])) {
            var head = tableRow(lines[0], 'th');
            var body = lines.slice(2).map(function(l) { return tableRow(l, 'td'); }).join('');
            return '<table><thead>' + head + '</thead><tbody>' + body + '</tbody></table>';
        }

        // Unordered or ordered list
        if (/^[-*]\s/.test(first) || /^\d+\.\s/.test(first)) {
            return renderList(lines);
        }

        // Default: paragraph — join wrapped lines with space
        return '<p>' + inline(lines.join(' ')) + '</p>';
    }).join('\n');

    return html;
}

// ── LOADER ────────────────────────────────────────────────────────────────

var currentLink = null;

function load(path, linkEl) {
    var content = document.getElementById('content');
    content.innerHTML = '<div class="loader"><div class="spinner"></div>Ładowanie\u2026</div>';

    if (currentLink) currentLink.classList.remove('active');
    currentLink = linkEl;
    if (linkEl) linkEl.classList.add('active');

    fetch(path)
        .then(function(res) {
            if (!res.ok) throw new Error('HTTP ' + res.status);
            return res.text();
        })
        .then(function(text) {
            content.innerHTML = '<div class="md">' + renderMd(text) + '</div>';
            content.scrollTop = 0;
        })
        .catch(function(e) {
            content.innerHTML =
                '<div class="md"><h1>Nie mo\u017cna za\u0142adowa\u0107</h1>' +
                '<p>\u015acie\u017cka: <code>' + esc(path) + '</code></p>' +
                '<p>B\u0142\u0105d: ' + esc(e.message) + '</p></div>';
        });
}

// ── INIT ──────────────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', function() {
    document.querySelectorAll('.sidebar-link').forEach(function(el) {
        el.addEventListener('click', function() {
            load(el.getAttribute('data-path'), el);
        });
    });

    // Load first doc on start
    var first = document.querySelector('.sidebar-link');
    if (first) load(first.getAttribute('data-path'), first);
});
