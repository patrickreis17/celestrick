async function checkout() {
    if (state.demo || state.paymentBusy) return;

    if (state.snap?.offline) {
        toast('Conecte à internet para abrir o pagamento de teste.');
        return;
    }

    if (state.snap?.access === 'pro') {
        toast('Seu PRO já está ativo. Não é necessário pagar.');
        return;
    }

    const client = window.CelestrickAuth.getClient();

    if (!client || !state.snap?.user) return;

    const checkoutUid = state.uid;
    const generation = checkoutEpoch;

    if (!(await confirmAction({
        title: 'Abrir pagamento de teste?',
        text: 'Use somente os dados de teste do Mercado Pago. O pagamento aprovado poderá liberar o PRO na conta autorizada para testes.',
        confirm: 'Continuar teste',
        iconName: 'wallet'
    }))) return;

    if (
        state.uid !== checkoutUid ||
        generation !== checkoutEpoch ||
        state.snap?.access === 'pro' ||
        state.paymentBusy
    ) return;

    state.paymentBusy = true;
    render();

    try {
        state.pendingCheckout = null;

        try {
            localStorage.removeItem(
                state.prefix + 'celestrick.checkout'
            );
        } catch (_) {}

        const { data, error } = await client.functions.invoke(
            'criar-pagamento',
            { body: {} }
        );

        if (
            state.uid !== checkoutUid ||
            generation !== checkoutEpoch
        ) return;

        if (error) {
            let message = 'Não foi possível abrir o pagamento de teste. Tente novamente.';

            try {
                const details = await error.context?.json();

                if (details?.erro) {
                    message = details.erro;
                }
            } catch (_) {}

            throw new Error(message);
        }

        if (
            !data?.sucesso ||
            data.ambiente !== 'teste' ||
            !data.referencia ||
            !validCheckout(data.checkout_url)
        ) {
            throw new Error(
                'A resposta do pagamento não pôde ser validada.'
            );
        }

        location.assign(data.checkout_url);

    } catch (error) {
        if (
            state.uid === checkoutUid &&
            generation === checkoutEpoch
        ) {
            const el = $('checkoutFeedback');

            if (el) {
                el.textContent = error.message;
                el.className = 'error-text';
            }

            toast(error.message);
        }

    } finally {
        if (
            state.uid === checkoutUid &&
            generation === checkoutEpoch
        ) {
            state.paymentBusy = false;

            document.querySelectorAll(
                '[data-action="checkout"]'
            ).forEach(el => {
                el.disabled = false;
            });
        }
    }
}
