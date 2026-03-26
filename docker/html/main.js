document.addEventListener('DOMContentLoaded', function() {
    document.querySelectorAll('.tab').forEach(function(btn) {
        btn.addEventListener('click', function() {
            var name = btn.getAttribute('data-tab');
            document.querySelectorAll('.tab-content').forEach(function(el) {
                el.classList.remove('active');
            });
            document.querySelectorAll('.tab').forEach(function(el) {
                el.classList.remove('active');
            });
            document.getElementById('tab-' + name).classList.add('active');
            btn.classList.add('active');
        });
    });
});
