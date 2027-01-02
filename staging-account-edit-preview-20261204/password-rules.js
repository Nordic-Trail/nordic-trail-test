// REG-01: zasady NOWEGO hasła (rejestracja i zmiana hasła). Nie używać w polu logowania: istniejące konta mogą mieć inne hasła.
// Minimum: 12 znaków Unicode (punkty kodowe). Maksimum: 72 bajty UTF-8, bo tyle przyjmuje Supabase Auth (bcrypt).
// Hasło nie jest obcinane, przycinane ani normalizowane. Komunikaty nigdy nie zawierają hasła.
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.NTPasswordRules=factory();})(typeof self!=='undefined'?self:this,function(){
 'use strict';
 const MIN=12,MAX=72;
 const characters=value=>Array.from(value).length,bytes=value=>new TextEncoder().encode(value).length;
 // '' = hasło spełnia zasady; inaczej komunikat dla użytkownika.
 function problem(password,repeat){
  if(typeof password!=='string'||characters(password)<MIN)return 'Hasło musi mieć co najmniej 12 znaków.';
  if(bytes(password)>MAX)return 'Hasło jest za długie. Użyj krótszego albo mniej polskich liter i emoji.';
  return password===repeat?'':'Hasła muszą być jednakowe.';
 }
 return Object.freeze({MIN,MAX,characters,bytes,problem});
});
