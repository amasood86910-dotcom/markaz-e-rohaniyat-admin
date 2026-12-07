'use strict';
// RAW source list: every row was read from a real public page (listing pages fetched on 2026-12-07). Nothing is invented.
// Deoband rows: [id, slug, title]  -> https://islamqa.org/hanafi/darulifta-deoband/<id>/<slug>/  (IslamQA.org index of Darulifta-Deoband.com answers)
const DEO = `138244|can-this-method-pay-interest-consider-other-points-first|Can this method pay interest? Consider other points first.
138239|is-reciting-surah-yaseen-daily-considered-a-bid-ah-and-not-sunnah|Is reciting Surah Yaseen daily considered a bid’ah and not Sunnah?
138240|what-is-the-expected-duration-of-paak-and-haiz-nifas-for-this-baby|What is the expected duration of Paak and Haiz/Nifas for this baby?
138236|can-2-nafl-in-masjid-e-quba-with-dua-for-marhums|Can 2 nafl in Masjid-e-Quba with dua for marhums?
138234|can-i-use-the-extra-money-taken-by-the-painting-labourer-to-pay-my-zakah|Can I use the extra money taken by the painting labourer to pay my zakah?
138235|what-should-i-do-if-i-encounter-something-like-jinn-ghost-or-witch|What should I do if I encounter something like jinn, ghost, or witch?
138233|should-i-pay-zakah-on-my-fixed-deposit-each-year-or-after-withdrawal|Should I pay zakah on my fixed deposit each year or after withdrawal?
138230|is-it-permissible-to-pray-4-rakats-of-nafl-with-only-one-salam|Is it permissible to pray 4 rakats of Nafl with only one salam?
138227|is-it-permissible-to-look-at-the-qur-an-without-wudu|Is it permissible to look at the Qur’an without Wudu?
138229|is-it-lawful-to-take-salary-for-teaching-quran|Is it lawful to take salary for teaching Quran?
138223|kaffarah-for-discharge-while-reciting-quran-and-thinking-of-intercourse|Kaffarah for discharge while reciting Quran and thinking of intercourse?
138221|can-i-plant-a-tree-on-my-mom-s-qabar-as-a-sunnah-act|Can I plant a tree on my mom's qabar as a sunnah act?
138219|is-my-ghusl-method-correct|Is my ghusl method correct?
138217|islamic-phone-screensavers-allowed|Islamic phone screensavers allowed?
138213|where-should-we-focus-our-eyes-while-takbeer-e-tereema|Where should we focus our eyes while Takbeer-e-Tereema?
138215|can-i-perform-zohar-namaaz-after-3-10|Can I perform Zohar namaaz after 3:10?
138210|dear-sheikh-is-it-permissible-to-pray-ishraq-salah-at-home|Dear Sheikh! Is it permissible to pray Ishraq Salah at home?
138211|is-seeking-allah-s-mercy-through-the-wasilah-of-auliya-necessary|Is seeking Allah's mercy through the wasilah of auliya necessary?
138207|what-is-the-meaning-of-a-dream-involving-a-marriage-and-death-or-killing|What is the meaning of a dream involving a marriage and death or killing?
138208|can-a-traveler-be-a-imam-and-lead-fardh-4-rakahs|Can a traveler be a Imam and lead Fardh 4 Rakahs?
138160|is-half-sleeved-shirt-salah-makrooh-due-to-hajj-ihram|Is half-sleeved shirt salah makrooh due to Hajj ihram?
138161|late-to-masjid-congregation-in-sajda-how-catch-up-on-fardh-salah|Late to Masjid, congregation in Sajda, how catch up on fardh salah?
138162|what-are-the-religious-implications-of-taking-an-oath-in-islam|What are the religious implications of taking an oath in Islam?
138159|does-keeping-pf-money-for-3-yrs-after-retirement-require-zakah-is-additional-money-interest|Does keeping PF money for 3 yrs after retirement require zakah & is additional money interest?
138158|aqiqah-for-adopted-boy-after-7-yrs-2-cows-or-shares-needed|Aqiqah for adopted boy after 7 yrs? 2 cows or shares needed?
138156|what-is-the-best-way-to-perform-hajj-e-badal-on-behalf-of-one-s-grandfather|What is the best way to perform Hajj-e-Badal on behalf of one's grandfather?
138157|how-many-rakats-will-i-offer-in-qasr-while-praying-behind-the-imam-2-or-4-rakats|How many rakats will I offer in Qasr while praying behind the Imam: 2 or 4 rakats?
138154|is-it-permissible-to-see-our-face-in-the-mirror-after-performing-wudhu|Is it permissible to see our face in the mirror after performing wudhu?
138155|how-many-times-a-year-is-it-mandatory-to-complete-the-holy-quran|How many times a year is it mandatory to complete the Holy Quran?
138153|utilizing-interest-money-to-pay-fees-taxes-imposed-by-the-saudi-government-on-expatriates|Utilizing interest money to pay fees/taxes imposed by the Saudi government on expatriates.
138151|what-are-the-ethical-considerations-when-providing-hajj-and-umrah-services-as-a-business|What are the ethical considerations when providing Hajj and Umrah services as a business?
138152|unable-to-perform-salah-when-troubles-occur-in-my-life|Unable to Perform Salah When Troubles Occur in My Life
138148|is-ac-drain-water-in-clean-vessel-valid-for-wudhu-salah-if-uncontaminated-and-far-from-reach|Is AC drain water in clean vessel valid for wudhu salah if uncontaminated and far from reach?
138149|can-i-offset-income-tax-with-interest-from-ppf-govt-registered-society-investments|Can I offset income tax with interest from PPF & govt-registered society investments?
138150|how-much-does-a-madrasah-receive-from-masjid-donation-funds|How much does a madrasah receive from Masjid donation funds?
138146|is-it-permissible-to-pray-irregularly|Is it permissible to pray irregularly?
138147|can-i-offer-qasr-salah-in-an-airport-while-traveling|Can I offer qasr salah in an airport while traveling?
138144|is-it-necessary-to-give-dam-when-accidentally-removing-hair-before-sa-i-during-umrah|Is it necessary to give dam when accidentally removing hair before sa'i during Umrah?
138145|tahajjud-in-congregation-during-last-10-nights-of-ramadan-with-2-rakahs-witr-and-1-rakah-after-salaam-despite-hanafi-and-shafai-imams|Tahajjud in congregation during last 10 nights of Ramadan with 2 rakahs witr and 1 rakah after salaam, despite Hanafi and Shafai Imams?
138143|is-ghusl-required-for-a-married-woman-who-fingers-or-is-fingered-without-orgasm-and-fluid-release|Is ghusl required for a married woman who fingers or is fingered without orgasm and fluid release?
138142|what-are-the-conditions-for-a-student-to-give-charity|What are the conditions for a student to give charity?
138139|is-there-a-shariah-approved-way-to-manage-extra-and-curly-hairs-on-my-beard-without-cutting-it|Is there a Shariah-approved way to manage extra and curly hairs on my beard without cutting it?
138140|does-clear-sticky-vaginal-discharge-after-urination-invalid-ghusl-2|Does clear sticky vaginal discharge after urination invalid ghusl?
138136|did-sleeping-through-iftari-invalidate-fast-if-so-is-kaffarah-or-making-up-fast-required|Did sleeping through Iftari invalidate fast, & if so, is kaffarah or making up fast required?
138137|is-it-mandatory-for-a-mother-who-is-breastfeeding-her-child-to-fast-or-not|Is it mandatory for a mother who is breastfeeding her child to fast or not?
138138|can-we-give-zakah-to-father-for-loan-without-telling-husbands-and-fulfilling-own-obligations|Can we give zakah to father for loan without telling husbands and fulfilling own obligations?
138135|how-do-i-pay-the-interest-which-comes-in-my-account-every-three-months|How do I pay the interest which comes in my account every three months?
138132|is-zakah-applicable-on-plots-purchased-with-different-intentions-sold-after-a-few-years|Is zakah applicable on plots purchased with different intentions & sold after a few years?
138133|can-a-mazur-e-wudhu-lead-salah-in-a-small-town-in-canada|Can a mazur-e-wudhu lead salah in a small town in Canada?
138134|after-urinating-do-i-need-to-change-my-underwear-or-wash-sprinkle-it-if-i-haven-t-done-wudhu-yet|After urinating, do I need to change my underwear or wash/sprinkle it if I haven't done wudhu yet?
138129|does-feeling-dizzy-or-sleepy-breaks-the-wudhu|Does feeling dizzy or sleepy breaks the wudhu?
138130|can-you-suggest-a-full-name-for-my-son-with-the-nickname-afraz|Can you suggest a full name for my son with the nickname Afraz?
138131|which-namaz-to-offer-while-traveling-200km-daily-between-roorkee-kotdwara-and-at-middle-stations|Which Namaz to offer while traveling 200km daily between Roorkee & Kotdwara and at middle stations?
138126|what-should-be-read-in-the-second-rakah-of-taraweeh-while-sitting|What should be read in the second Rakah of Taraweeh while sitting?
138127|do-i-need-to-pay-zakah-on-plots-bought-as-an-investment-for-the-future|Do I need to pay zakah on plots bought as an investment for the future?
138128|should-i-pray-qasr-salat-when-i-m-in-kolkata-or-my-native-place-for-2-4-days|Should I pray qasr salat when I'm in Kolkata or my native place for 2-4 days?
138123|is-it-lawful-to-have-an-iftar-party-dawat-in-the-premises-of-a-masjid|Is it lawful to have an iftar party (Dawat) in the premises of a masjid?
138124|can-one-pray-zuhr-asr-maghrib-and-isha-behind-an-imam-who-didn-t-recite-fajr|Can one pray Zuhr, Asr, Maghrib, and Isha behind an imam who didn't recite Fajr?
138125|can-women-read-tarawih-at-home-and-is-it-necessary-to-complete-one-parah-of-the-quran-in-20-rakats-of-tarawih|Can women read Tarawih at home, and is it necessary to complete one Parah of the Quran in 20 Rakats of Tarawih?
137668|i-want-to-know-that-can-any-one-stop-our-income-by-black-magic|I want to know that can any one stop our Income by Black Magic?
137665|can-i-give-zakah-for-my-handicapped-uncle-s-daughter-s-marriage|Can I give zakah for my handicapped uncle’s daughter’s marriage?
137666|is-mussels-halal-to-eat-in-ahnaf-mazhab|Is mussels halal to eat in Ahnaf mazhab?
137667|can-we-split-zakat-payments-unequally-without-affecting-total-zakat|Can we split zakat payments unequally without affecting total zakat?
137662|when-does-sperm-release-occur|When does sperm release occur?
137659|what-is-the-procedure-for-making-up-missed-prayers-salah-when-travelling|What is the procedure for making up missed prayers (Salah) when travelling?
137660|can-i-buy-any-item-from-a-shop-on-easy-monthly-installment|Can I buy any item from a shop on easy monthly installment?
137661|can-i-pray-fardh-salah-sitting-on-a-flight-do-i-need-to-repeat-it|Can I pray fardh salah sitting on a flight? Do I need to repeat it?
137657|is-a-widow-s-pension-payable-to-a-child|Is a widow’s pension payable to a child?
137658|is-qasr-or-full-salah-wajib-when-visiting-home-for-1-10-days|Is qasr or full salah wajib when visiting home for 1-10 days?
137653|in-what-way-is-sajda-different-for-men-and-women|In what way is sajda different for men and women?
137654|repeat-wudhu-if-gas-passes-or-continue|Repeat wudhu if gas passes or continue?
137655|does-urinating-cause-a-sticky-fluid-to-come-out|Does Urinating Cause a Sticky Fluid to Come Out?
137656|q1-count-zakah-money-in-6-months|Q1: Count zakah money in 6 months?
137651|walimah-if-boy-s-family-hosts-night-function-dinner-with-nikah-same-day|Walimah if boy’s family hosts night function & dinner with nikah same day?
137626|do-our-relatives-see-us-when-we-visit-their-graves|Do our relatives see us when we visit their graves?
137627|will-wudhu-break-if-blood-comes-from-a-minor-injury|Will Wudhu Break if Blood Comes From a Minor Injury?
137621|my-question-is-every-day-i-miss-the-fajr-prayer-salah-what-can-i-do-now|My question is, every day I miss the Fajr prayer, salah. What can I do now?
137618|is-it-possible-to-cut-our-nails-on-wednesday|Is it possible to cut our nails on Wednesday?
137616|is-sana-mandatory-when-joining-late-behind-the-imam|Is Sana mandatory when joining late behind the Imam?
137614|how-is-namaz-performed-during-eclipses|How is namaz performed during eclipses?
137615|is-there-a-way-to-reconcile-the-oath-taken-and-not-have-to-pay-kaffarah|Is there a way to reconcile the oath taken and not have to pay kaffarah?
137611|namazi-s-minimum-passing-distance-in-masjid|Namazi’s minimum passing distance in Masjid?
137612|is-raising-hands-in-witr-salah-permissible-in-hanafi-madhhab|Is raising hands in Witr Salah permissible in Hanafi Madhhab?
137586|is-selling-land-halal-or-haram|Is selling land halal or haram?
137588|is-it-halal-to-spend-interest-earnings-in-paying-of-bank-charges|Is it Halal to spend interest earnings in paying of bank charges?
137585|what-are-some-wazifah-and-prophetic-medicines-for-having-a-child|What are some wazifah and prophetic medicines for having a child?
137581|bank-loan-for-dairy-farm-buffaloes|Bank loan for dairy farm buffaloes?
137582|is-broiler-chicken-or-egg-halal-according-to-islamic-law|Is broiler chicken or egg halal according to Islamic law?
137579|is-halal-certified-non-muslim-food-veg-or-non-veg|Is halal-certified non-Muslim food veg or non-veg?
137564|is-it-permissible-in-islam-to-buy-things-on-emi-with-zero-interest|Is it permissible in Islam to buy things on EMI with zero interest?
137555|is-it-allowed-to-greet-salam-in-an-empty-showroom-shop|Is it allowed to greet Salam in an empty showroom/shop?
137556|is-it-permissible-to-perform-salah-in-front-of-a-mirror|Is it permissible to perform salah in front of a mirror?
137554|ghusl-needed-if-clothed-private-parts-touch-while-sleeping-and-hugging|Ghusl needed if clothed private parts touch while sleeping and hugging?
137549|is-it-halal-to-use-the-insurance-money-to-buy-a-new-bike|Is it halal to use the insurance money to buy a new bike?
137550|what-is-the-opinion-of-muftis-and-ulama-on-the-use-of-interest-money|What is the opinion of Muftis and Ulama on the use of interest money?
137551|is-it-permissible-to-accept-a-salary-from-a-job-requiring-daily-shaving|Is it permissible to accept a salary from a job requiring daily shaving?
137547|is-buying-a-product-on-emi-halal-for-everyone|Is buying a product on EMI halal for everyone?
137544|can-interest-obtained-from-private-banks-be-used-to-pay-income-tax|Can interest obtained from private banks be used to pay income tax?
137545|can-one-recite-quranic-verses-while-having-paan-or-gutkha-in-mouth|Can one recite Quranic verses while having paan or gutkha in mouth?
137536|can-one-marry-their-phuphi-ki-beti-in-hanafi-law|Can one marry their phuphi ki beti in Hanafi law?
137534|how-do-you-reconstruct-a-mosque-with-a-parking-basement|How do you reconstruct a mosque with a parking basement?
137535|how-do-these-words-affect-their-nikah-according-to-quran-and-hadith|How do these words affect their nikah according to Quran and Hadith?
137541|should-i-keep-my-daughter-s-name-as-khansa-despite-criticism-from-ulama|Should I keep my daughter's name as Khansa despite criticism from Ulama?`;
module.exports = { DEO };
