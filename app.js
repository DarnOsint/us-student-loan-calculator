/**
 * US Student Loan Calculator
 * Supports: Standard 10-Year, Graduated, Extended, SAVE, IBR, ICR
 * Federal rates 2024-25: 6.53% undergrad, 8.08% grad
 */

(function () {
    'use strict';

    // 2024 Federal Poverty Guidelines (48 contiguous states)
    const POVERTY_LINE = {
        1: 15060,
        2: 20440,
        3: 25820,
        4: 31200,
        5: 36580,
        6: 41960,
        7: 47340,
        8: 52720
    };

    const FEDERAL_RATES = {
        undergrad: 6.53,
        grad: 8.08
    };

    // DOM refs
    const loanBalanceEl = document.getElementById('loanBalance');
    const loanTypeEl = document.getElementById('loanType');
    const interestRateEl = document.getElementById('interestRate');
    const annualIncomeEl = document.getElementById('annualIncome');
    const familySizeEl = document.getElementById('familySize');
    const pslfEl = document.getElementById('pslf');
    const calculateBtn = document.getElementById('calculateBtn');

    const resultsSection = document.getElementById('resultsSection');
    const resultsGrid = document.getElementById('resultsGrid');
    const comparisonSection = document.getElementById('comparisonSection');
    const comparisonBody = document.getElementById('comparisonBody');
    const pslfSection = document.getElementById('pslfSection');
    const pslfInfo = document.getElementById('pslfInfo');

    // Auto-set interest rate when loan type changes
    loanTypeEl.addEventListener('change', function () {
        if (this.value === 'undergrad') {
            interestRateEl.value = FEDERAL_RATES.undergrad;
        } else if (this.value === 'grad') {
            interestRateEl.value = FEDERAL_RATES.grad;
        }
        // custom: leave as-is
    });

    calculateBtn.addEventListener('click', calculate);

    function calculate() {
        const balance = parseFloat(loanBalanceEl.value) || 0;
        const rate = parseFloat(interestRateEl.value) || 0;
        const income = parseFloat(annualIncomeEl.value) || 0;
        const familySize = parseInt(familySizeEl.value) || 1;
        const pursuingPSLF = pslfEl.value === 'yes';

        if (balance <= 0) {
            alert('Please enter a loan balance greater than $0.');
            return;
        }
        if (rate <= 0) {
            alert('Please enter an interest rate greater than 0%.');
            return;
        }

        const monthlyRate = rate / 100 / 12;
        const povertyLine = POVERTY_LINE[familySize] || POVERTY_LINE[1];

        const plans = [];

        // 1. Standard 10-Year
        plans.push(calcStandard(balance, monthlyRate, 120));

        // 2. Graduated
        plans.push(calcGraduated(balance, monthlyRate, 120));

        // 3. Extended (25-year fixed) — available for balances > $30,000
        if (balance >= 30000) {
            plans.push(calcStandard(balance, monthlyRate, 300, 'Extended (25-Year)'));
        }

        // 4. SAVE — 10% of discretionary income (AGI - 225% poverty line)
        const savePayment = calcIDR(balance, monthlyRate, income, povertyLine, 2.25, 0.10, 'SAVE', 240, pursuingPSLF);
        plans.push(savePayment);

        // 5. IBR — 15% of discretionary income (AGI - 150% poverty line)
        const ibrPayment = calcIDR(balance, monthlyRate, income, povertyLine, 1.50, 0.15, 'IBR', 300, pursuingPSLF);
        plans.push(ibrPayment);

        // 6. ICR — 20% of discretionary income (AGI - 100% poverty line)
        const icrPayment = calcIDR(balance, monthlyRate, income, povertyLine, 1.00, 0.20, 'ICR', 300, pursuingPSLF);
        plans.push(icrPayment);

        renderResults(plans, pursuingPSLF, balance, monthlyRate);
    }

    /**
     * Standard / Extended fixed payment
     */
    function calcStandard(balance, monthlyRate, termMonths, name) {
        name = name || 'Standard (10-Year)';
        const payment = calcFixedPayment(balance, monthlyRate, termMonths);
        const totalPaid = payment * termMonths;
        const totalInterest = totalPaid - balance;
        const payoffDate = futureDate(termMonths);

        return {
            name: name,
            monthlyPayment: payment,
            totalInterest: totalInterest,
            totalPaid: totalPaid,
            payoffDate: payoffDate,
            months: termMonths,
            forgiveness: null,
            forgivenAmount: 0
        };
    }

    /**
     * Graduated — starts low, increases every 2 years
     * Simplified: starts at ~60% of standard, increases by ~15% every 24 months
     */
    function calcGraduated(balance, monthlyRate, termMonths) {
        const standardPayment = calcFixedPayment(balance, monthlyRate, termMonths);
        let startPayment = standardPayment * 0.6;
        const steps = Math.ceil(termMonths / 24);
        const growthFactor = Math.pow(standardPayment * 1.5 / startPayment, 1 / (steps - 1));

        let remaining = balance;
        let totalPaid = 0;
        let months = 0;

        for (let step = 0; step < steps && remaining > 0; step++) {
            const payment = startPayment * Math.pow(growthFactor, step);
            for (let m = 0; m < 24 && remaining > 0; m++) {
                const interest = remaining * monthlyRate;
                const principal = Math.min(payment - interest, remaining);
                if (payment <= interest) {
                    // Payment doesn't cover interest — cap at term
                    remaining += interest - payment;
                    totalPaid += payment;
                } else {
                    remaining -= principal;
                    totalPaid += interest + principal;
                }
                months++;
                if (months >= termMonths) break;
            }
        }

        // If balance remains at end of term, pay it off
        if (remaining > 0) {
            totalPaid += remaining;
            remaining = 0;
        }

        const totalInterest = totalPaid - balance;
        const avgPayment = totalPaid / months;

        return {
            name: 'Graduated',
            monthlyPayment: avgPayment,
            totalInterest: totalInterest,
            totalPaid: totalPaid,
            payoffDate: futureDate(months),
            months: months,
            forgiveness: null,
            forgivenAmount: 0
        };
    }

    /**
     * IDR plans: SAVE, IBR, ICR
     */
    function calcIDR(balance, monthlyRate, income, povertyLine, povertyMultiplier, paymentPercent, name, forgivenessMonths, pursuingPSLF) {
        const discretionary = Math.max(0, income - povertyLine * povertyMultiplier);
        let monthlyPayment = (discretionary * paymentPercent) / 12;

        // IDR payment floor: $0 if discretionary income is 0
        monthlyPayment = Math.max(0, monthlyPayment);

        const standardPayment = calcFixedPayment(balance, monthlyRate, 120);

        // IDR payment is capped at the standard 10-year payment
        const cappedPayment = Math.min(monthlyPayment, standardPayment);

        let remaining = balance;
        let totalPaid = 0;
        let months = 0;
        const effectiveForgivenessMonths = pursuingPSLF ? 120 : forgivenessMonths;

        while (remaining > 0.01 && months < effectiveForgivenessMonths) {
            const interest = remaining * monthlyRate;
            const payment = Math.min(cappedPayment, remaining + interest);
            const principal = payment - interest;

            if (principal > 0) {
                remaining -= principal;
            } else {
                // Negative amortization for SAVE: unpaid interest may be subsidized
                if (name === 'SAVE') {
                    // SAVE subsidizes unpaid interest — balance doesn't grow
                    totalPaid += payment;
                    months++;
                    continue;
                } else {
                    remaining += (interest - payment);
                }
            }

            totalPaid += payment;
            months++;
        }

        const forgivenAmount = remaining > 0.01 ? remaining : 0;
        let forgivenessLabel = null;

        if (forgivenAmount > 0) {
            if (pursuingPSLF) {
                forgivenessLabel = 'PSLF after 10 years';
            } else {
                forgivenessLabel = `After ${forgivenessMonths / 12} years`;
            }
        }

        // Total paid does not include forgiven amount
        const totalInterest = totalPaid - (balance - forgivenAmount);

        return {
            name: name,
            monthlyPayment: cappedPayment,
            totalInterest: totalInterest,
            totalPaid: totalPaid,
            payoffDate: futureDate(months),
            months: months,
            forgiveness: forgivenessLabel,
            forgivenAmount: forgivenAmount
        };
    }

    /**
     * Fixed monthly payment formula
     */
    function calcFixedPayment(principal, monthlyRate, termMonths) {
        if (monthlyRate === 0) return principal / termMonths;
        return principal * (monthlyRate * Math.pow(1 + monthlyRate, termMonths)) /
            (Math.pow(1 + monthlyRate, termMonths) - 1);
    }

    /**
     * Returns a formatted date string N months from now
     */
    function futureDate(months) {
        const d = new Date();
        d.setMonth(d.getMonth() + months);
        return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short' });
    }

    /**
     * Format currency
     */
    function fmt(n) {
        return '$' + Math.round(n).toLocaleString('en-US');
    }

    /**
     * Render all results
     */
    function renderResults(plans, pursuingPSLF, balance, monthlyRate) {
        // Show sections
        resultsSection.style.display = '';
        comparisonSection.style.display = '';

        // Find the plan with the lowest total cost (totalPaid)
        let lowestIdx = 0;
        plans.forEach(function (p, i) {
            if (p.totalPaid < plans[lowestIdx].totalPaid) lowestIdx = i;
        });

        // Summary: show Standard plan results at top
        const std = plans[0];
        resultsGrid.innerHTML = [
            resultCard('Monthly Payment', fmt(std.monthlyPayment), 'blue'),
            resultCard('Total Interest', fmt(std.totalInterest), 'red'),
            resultCard('Total Repaid', fmt(std.totalPaid), 'green'),
            resultCard('Payoff Date', std.payoffDate, 'blue')
        ].join('');

        // Comparison table
        comparisonBody.innerHTML = '';
        plans.forEach(function (p, i) {
            const tr = document.createElement('tr');
            if (i === lowestIdx) tr.className = 'best-plan';

            let forgivenessCell = '<span class="forgiveness-badge no">None</span>';
            if (p.forgiveness) {
                forgivenessCell = '<span class="forgiveness-badge yes">' + p.forgiveness + '</span>';
                if (p.forgivenAmount > 0) {
                    forgivenessCell += '<br><small style="color:var(--green)">' + fmt(p.forgivenAmount) + ' forgiven</small>';
                }
            }

            tr.innerHTML =
                '<td>' + p.name + '</td>' +
                '<td>' + fmt(p.monthlyPayment) + '/mo</td>' +
                '<td>' + fmt(p.totalInterest) + '</td>' +
                '<td>' + fmt(p.totalPaid) + '</td>' +
                '<td>' + p.payoffDate + '</td>' +
                '<td>' + forgivenessCell + '</td>';

            comparisonBody.appendChild(tr);
        });

        // PSLF section
        if (pursuingPSLF) {
            pslfSection.style.display = '';
            const savePlan = plans.find(function (p) { return p.name === 'SAVE'; });
            const standardPayment = calcFixedPayment(balance, monthlyRate, 120);

            pslfInfo.innerHTML =
                '<div class="pslf-detail"><span class="pslf-label">Qualifying Payments Needed</span><span class="pslf-value">120 payments (10 years)</span></div>' +
                '<div class="pslf-detail"><span class="pslf-label">Recommended IDR Plan</span><span class="pslf-value">SAVE (lowest payment)</span></div>' +
                '<div class="pslf-detail"><span class="pslf-label">SAVE Monthly Payment</span><span class="pslf-value">' + fmt(savePlan.monthlyPayment) + '</span></div>' +
                '<div class="pslf-detail"><span class="pslf-label">Standard Monthly Payment</span><span class="pslf-value">' + fmt(standardPayment) + '</span></div>' +
                '<div class="pslf-detail"><span class="pslf-label">Monthly Savings with SAVE</span><span class="pslf-value" style="color:var(--green)">' + fmt(standardPayment - savePlan.monthlyPayment) + '</span></div>' +
                '<div class="pslf-detail"><span class="pslf-label">Estimated Forgiven Amount</span><span class="pslf-value" style="color:var(--green)">' + fmt(savePlan.forgivenAmount) + '</span></div>' +
                '<div class="pslf-note">PSLF forgives the remaining balance after 120 qualifying monthly payments while working full-time for an eligible employer (government, non-profit). You must be enrolled in an IDR plan. PSLF forgiveness is tax-free.</div>';
        } else {
            pslfSection.style.display = 'none';
        }

        // Scroll to results
        resultsSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    function resultCard(label, value, color) {
        return '<div class="result-card">' +
            '<div class="label">' + label + '</div>' +
            '<div class="value ' + color + '">' + value + '</div>' +
            '</div>';
    }

})();
