# Testes da versão beta

Testam as funções de `beta/js` em Node, com o DOM simulado (jsdom) e o Firebase trocado por um stub local. Nada é gravado no Firebase de verdade.

```
cd beta/tests
npm install
npm test
```

Precisa do Node 20 ou mais novo.

- `test.mjs`: os testes. Os marcados "AINDA ABERTO" mostram falhas que só somem com Firebase Auth e regras do Firestore.
- `firebase-stub.mjs`: Firebase falso, que registra as escritas em `globalThis.__writes`.
- `loader.mjs` e `register.mjs`: redirecionam os imports do Firebase (CDN) para o stub.
