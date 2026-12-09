/* Celestrick 3.3 — escolhas visuais fixas; nunca usadas para autorizar acesso. */
(function (root) {
  'use strict';
  const choices = Object.freeze([
    { id: 'initial', name: 'Minha inicial', description: 'A primeira letra do seu nome' },
    { id: 'volt', name: 'Volt', description: 'A energia de um novo começo' },
    { id: 'lumi', name: 'Lumi', description: 'Boas ideias para consumir melhor' },
    { id: 'chuveirao', name: 'Dr. Chuveirão', description: 'O personagem dos banhos demorados' },
    { id: 'furacao', name: 'Furacão', description: 'Um secador cheio de personalidade' },
    { id: 'frost', name: 'Frost', description: 'Estilo tranquilo, trabalho constante' }
  ].map(Object.freeze));
  const ids = new Set(choices.map(item => item.id));
  const normalize = id => ids.has(id) ? id : 'initial';
  const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  function render(id, name = '', extraClass = '') {
    const choice = normalize(id);
    const letter = Array.from(String(name).trim())[0]?.toLocaleUpperCase('pt-BR') || 'C';
    return `<span class="avatar-portrait avatar-${choice} ${escape(extraClass)}" aria-hidden="true">${choice === 'initial' ? `<span class="avatar-initial">${escape(letter)}</span>` : `<img src="assets/avatars/${choice}.webp" alt="" width="384" height="384" decoding="async">`}</span>`;
  }
  root.CelestrickAvatars = Object.freeze({ choices, normalize, render });
})(window);
