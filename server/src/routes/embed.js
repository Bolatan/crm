import { Router } from 'express';

const router = Router();

// Lightweight zero-dependency embeddable website lead capture widget (FR-SC-08).
router.get('/form.js', (req, res) => {
  const origin = `${req.get('x-forwarded-proto') || req.protocol}://${req.get('host')}`;
  res.type('application/javascript; charset=utf-8').send(`(function(){
  var scripts = document.querySelectorAll('script[src*="/embed/form.js"]');
  var current = document.currentScript || scripts[scripts.length - 1];
  var baseUrl = (current && current.getAttribute('data-crm-url')) || ${JSON.stringify(origin)};
  var targets = document.querySelectorAll('[data-crm-form]');
  if (!targets.length && current && current.parentNode) {
    var auto = document.createElement('div');
    auto.setAttribute('data-crm-form', '');
    current.parentNode.insertBefore(auto, current.nextSibling);
    targets = [auto];
  }
  var params = new URLSearchParams(window.location.search);
  var attr = {
    utm_source: params.get('utm_source') || (params.get('gclid') ? 'google' : params.get('fbclid') ? 'facebook' : params.get('ttclid') ? 'tiktok' : params.get('li_fat_id') ? 'linkedin' : null),
    utm_medium: params.get('utm_medium') || ((params.get('gclid') || params.get('fbclid') || params.get('ttclid') || params.get('li_fat_id')) ? 'cpc' : null),
    utm_campaign: params.get('utm_campaign'),
    utm_content: params.get('utm_content'),
    utm_term: params.get('utm_term'),
    fbclid: params.get('fbclid'),
    gclid: params.get('gclid'),
    ttclid: params.get('ttclid'),
    li_fat_id: params.get('li_fat_id'),
    click_id: params.get('click_id') || params.get('fbclid') || params.get('gclid') || params.get('ttclid') || params.get('li_fat_id')
  };
  targets.forEach(function(el){
    var mode = el.getAttribute('data-mode') || (current && current.getAttribute('data-mode')) || 'inline';
    var formId = el.getAttribute('data-form-id') || (current && current.getAttribute('data-form-id')) || 'embedded-web-form';
    var source = el.getAttribute('data-source') || (current && current.getAttribute('data-source')) || 'website';
    if (mode === 'iframe') {
      var iframe = document.createElement('iframe');
      var q = new URLSearchParams(window.location.search);
      q.set('embed', '1');
      q.set('form_id', formId);
      iframe.src = baseUrl.replace(/\\/$/, '') + '/capture?' + q.toString();
      iframe.style.cssText = 'width:100%;min-height:540px;border:0;border-radius:12px;';
      el.innerHTML = '';
      el.appendChild(iframe);
      return;
    }
    el.innerHTML = '<form class="crm-embed-form" style="font-family:system-ui,sans-serif;max-width:420px;padding:20px;border:1px solid #e2e8f0;border-radius:12px;background:#fff;display:grid;gap:12px">'
      + '<div style="font-weight:600;font-size:18px;color:#0f172a">Get in touch</div>'
      + '<input name="name" required placeholder="Full name *" style="padding:10px;border:1px solid #cbd5e1;border-radius:8px" />'
      + '<input name="email" type="email" placeholder="Email" style="padding:10px;border:1px solid #cbd5e1;border-radius:8px" />'
      + '<input name="phone" type="tel" placeholder="Phone" style="padding:10px;border:1px solid #cbd5e1;border-radius:8px" />'
      + '<textarea name="message" rows="3" placeholder="How can we help?" style="padding:10px;border:1px solid #cbd5e1;border-radius:8px"></textarea>'
      + '<label style="font-size:12px;color:#475569;display:flex;gap:8px;align-items:flex-start"><input name="consent" type="checkbox" required /> I agree to be contacted regarding this inquiry.</label>'
      + '<button type="submit" style="padding:10px 16px;background:#0f172a;color:#fff;border:0;border-radius:8px;font-weight:600;cursor:pointer">Submit</button>'
      + '<div data-crm-status style="font-size:13px"></div>'
      + '</form>';
    var form = el.querySelector('form');
    var status = el.querySelector('[data-crm-status]');
    form.addEventListener('submit', function(ev){
      ev.preventDefault();
      var fd = new FormData(form);
      status.style.color = '#475569';
      status.textContent = 'Sending...';
      fetch(baseUrl.replace(/\\/$/, '') + '/backend/v1/leads/capture', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign({
          name: fd.get('name'),
          email: fd.get('email'),
          phone: fd.get('phone'),
          message: fd.get('message'),
          consent: fd.get('consent') === 'on',
          consent_source: 'embed_widget',
          source: source,
          form_id: formId,
          form_name: formId
        }, attr))
      }).then(function(r){ return r.json().then(function(j){ return { ok: r.ok, j: j }; }); })
        .then(function(res){
          if (!res.ok) throw new Error((res.j && res.j.error) || 'Submission failed');
          status.style.color = '#059669';
          status.textContent = 'Thank you! We received your details.';
          form.reset();
        })
        .catch(function(err){
          status.style.color = '#dc2626';
          status.textContent = err.message || 'Submission failed';
        });
    });
  });
})();`);
});

export default router;
